import { RoleMemory, GrantedMemory } from "./role-memory";
import { registerRoleHandlers, cancelMemoryJobs, memoryChanged } from "./role-handlers";
import { historyStorage } from "./history-storage";
import type { MetadataAction } from "@shared/workspace-care";
import { KnowledgeLibraries } from "./knowledge-libraries";
import { cancelKnowledge, registerKnowledge, notifyLibraryRepair } from "./knowledge";
import path from "node:path";
import { app, shell } from "electron";
import { Conversations } from "./conversations";
import { TurnTracker } from "./turn-tracker";
import { eligible } from "./project-evidence";
import { inspectTarget } from "../git/restore";
import { isInvocation, validId } from "./codex-client";
import { maxSessions, type AccessDetails, type ConversationAction } from "@shared/collaboration";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createConnectionManager } from "./connection";
import { writeFile } from "node:fs/promises";
import { NoteHistory, activity, fileIdentity, type Activity } from "./history";
import { lstatSync } from "node:fs";
import { hasExactEntryPath } from "../workspace/exact-entry-path";
import { readText } from "../file-system/text";
import { fileSystem } from "../file-system";
import { writeExistingFile } from "../file-system/guarded-write";
import { SharedHistory } from "./shared-history";
import { onSampled, sampleWorkspace, SharedResources } from "./resources";
import { handleAppIpc, onAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { workspaceManager } from "../workspace";
import { windowManager } from "../window-manager";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import type { ConnectionAction, ReviewAction, ShareNotes, Revision, RevisionRequest } from "@shared/collaboration";
import { requireInput } from "./notebook";
import { NoteReview, validateScope } from "./review";
import { AccessInbox, inboxService } from "./inbox";
import { openBridge } from "./bridge";

type ResolvePath = (event: Electron.IpcMainInvokeEvent, file: string, operation: string) => string;
interface ActiveTask {
  windowId: number;
  ready: boolean;
  permissions: () => Promise<AccessDetails>;
  review: NoteReview;
  activity: Activity;
  tracker: TurnTracker;
  valid: () => boolean;
  stop: () => void;
}
const active = new Map<string, ActiveTask>();
// Every grant created by this window has the same lifetime boundary. Keep
// one set of navigation/crash listeners, independent of the number of agents.
const stopByWindow = new Map<number, () => void>();
function watchWindow(sender: Electron.WebContents) {
  const id = sender.id;
  if (stopByWindow.has(id)) return;
  const stop = () => {
    for (const item of active.values()) if (item.windowId === id) item.stop();
  };
  stopByWindow.set(id, stop);
  sender.once("destroyed", stop);
  sender.once("did-navigate", stop);
  sender.once("render-process-gone", stop);
}
function unwatchIfIdle(sender: Electron.WebContents, id: number) {
  const stop = stopByWindow.get(id);
  if (!stop || [...active.values()].some((item) => item.windowId === id)) return;
  stopByWindow.delete(id);
  sender.removeListener("destroyed", stop);
  sender.removeListener("did-navigate", stop);
  sender.removeListener("render-process-gone", stop);
}
function sessionFor(windowId: number, task: string) {
  const session = active.get(task);
  return session?.windowId === windowId && session.ready && session.valid() ? session : undefined;
}
let recentWindow: number | undefined;
const inbox = new AccessInbox(() => {
  const entries = windowManager.getAllEntries().filter((e) => !e.window.isDestroyed() && e.workspacePath);
  const entry =
    entries.find((e) => e.window.isFocused()) ??
    entries.find((e) => e.window.id === recentWindow) ??
    (entries.length === 1 ? entries[0] : undefined);
  if (!entry) return;
  const { window, workspaceRevision } = entry;
  const sender = window.webContents;
  return {
    windowId: sender.id,
    valid: () =>
      !sender.isDestroyed() && windowManager.getEntryByWebContents(sender)?.workspaceRevision === workspaceRevision,
    changed: () => sender.send("collaboration:changed")
  };
});

export function registerConnectionHandlers() {
  const home = homedir();
  const serve = inboxService(home, inbox);
  app.on("browser-window-focus", (_event, win) => {
    recentWindow = win.id;
  });
  app.once("will-quit", () => {
    cancelMemoryJobs();
    cancelKnowledge();
    void serve(false);
  });
  const connection = createConnectionManager(
    {
      home,
      codexHome: path.resolve(process.env.CODEX_HOME || path.join(home, ".codex")),
      executable: process.execPath,
      bundle: app.isPackaged
        ? path.join(process.resourcesPath, "zhiyuan-notes")
        : fileURLToPath(new URL("../../../../skills/zhiyuan-notes", import.meta.url))
    },
    () => {
      for (const { window } of windowManager.getAllEntries()) {
        if (!window.isDestroyed()) window.webContents.send("collaboration:connectionChanged");
      }
    }
  );
  async function check(action: ConnectionAction) {
    const result = await connection(action);
    await serve(result.state === "connected");
    return result;
  }
  handleAppIpc(
    "collaboration:connection",
    wrapIpcHandlerWithEvent(async (_event, action: ConnectionAction) => {
      requireInput(["status", "connect", "disconnect", "test", "repair"].includes(action));
      const result = await check(action);
      if (action === "disconnect" && result.state === "available") {
        cancelMemoryJobs();
        cancelKnowledge();
        for (const session of active.values()) session.stop();
      }
      return result;
    }, "CONNECTION_FAILED")
  );
  return () => void check("status");
}

export function registerCollaborationHandlers(resolvePath: ResolvePath) {
  registerRoleHandlers();
  registerKnowledge(saveVersion);
  onAppIpc("collaboration:sampled", onSampled);
  const writing = new Set<string>();
  // A browsing cache never authorizes a write. Restore and undo verify the on-disk state afresh.
  const archives = new WeakMap<Electron.WebContents, NoteHistory>();
  function browse(event: Electron.IpcMainInvokeEvent) {
    const { workspacePath } = getCallerWorkspaceScope(event);
    let archive = archives.get(event.sender);
    if (archive?.workspace !== workspacePath) {
      archive = new NoteHistory(workspacePath);
      archives.set(event.sender, archive);
    }
    return archive;
  }
  const conversations = new WeakMap<NoteHistory, Conversations>();
  function local(history: NoteHistory) {
    let store = conversations.get(history);
    if (!store) {
      store = new Conversations(app.getPath("userData"), history.workspace);
      conversations.set(history, store);
    }
    return store;
  }
  async function saveVersion(
    event: Electron.IpcMainInvokeEvent,
    workspacePath: string,
    valid: () => boolean,
    task: Activity,
    entry: Pick<Revision, "file" | "before" | "after" | "reason" | "action">,
    expectedHead?: number
  ) {
    const { file, before: expected, after: next } = entry;
    requireInput(eligible(file));
    inspectTarget(workspacePath, file);
    const resolve = () => resolvePath(event, path.join(workspacePath, file), "collaboration:decide");
    const target = resolve();
    requireInput(valid() && !writing.has(target), "File busy");
    const history = new NoteHistory(workspacePath);
    writing.add(target);
    try {
      if (expectedHead !== undefined) {
        const head = history.get(expectedHead);
        requireInput(head.head === expectedHead && head.file === file);
      }
      if (expected === null) {
        requireInput(next !== null);
        requireInput(!lstatSync(target, { throwIfNoEntry: false }), "Name unavailable");
        const parent = path.posix.dirname(file);
        requireInput(parent === "." || (await hasExactEntryPath(workspacePath, parent, true)), "Folder moved");
        requireInput(lstatSync(path.dirname(target)).isDirectory());
      } else {
        requireInput(await hasExactEntryPath(workspacePath, file, false), "Note moved");
        requireInput(lstatSync(target).isFile() && (await readText(target)) === expected, "Note has changed");
      }
      requireInput(valid() && target === resolve(), "Workspace changed");
      const transaction = history.begin(task, entry);
      try {
        if (expected === null) await writeFile(target, next!, { encoding: "utf8", flag: "wx", mode: 0o600 });
        else if (next === null) {
          history.assertIdentity(file, target);
          inspectTarget(workspacePath, file);
          await fileSystem.deleteFile(target);
        } else
          await writeExistingFile(target, next, expected, () => {
            requireInput(valid() && target === resolve());
            inspectTarget(workspacePath, file);
          });
      } catch (error) {
        transaction.cancel();
        throw error;
      }
      transaction.commit(next === null ? null : fileIdentity(target));
    } finally {
      writing.delete(target);
    }
  }

  handleAppIpc(
    "collaboration:storage",
    wrapIpcHandlerWithEvent(async (event, token?: string) => {
      const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
      const valid = () => {
        const scope = getCallerWorkspaceScope(event);
        return scope.workspacePath === workspacePath && scope.workspaceRevision === workspaceRevision;
      };
      return historyStorage(workspacePath, valid, token);
    })
  );
  handleAppIpc(
    "collaboration:metadata",
    wrapIpcHandlerWithEvent(async (event, action: MetadataAction) => {
      const { workspacePath } = getCallerWorkspaceScope(event);
      const { issue } = action;
      const broken =
        issue.kind === "history"
          ? browse(event).issue(issue.id)
          : new KnowledgeLibraries(workspacePath, app.getPath("userData")).problem(
              issue.kind === "registry" ? undefined : issue.id
            );
      requireInput(broken && broken.issue.kind === issue.kind && broken.issue.id === issue.id);
      if (action.type === "locate") {
        shell.showItemInFolder(broken.locate());
        return;
      }
      requireInput(
        action.type === "recover" && ![...writing].some((file) => file.startsWith(workspacePath + path.sep))
      );
      if (issue.kind !== "history") notifyLibraryRepair(workspacePath);
      broken.recover(issue.backup?.token);
      archives.delete(event.sender);
    })
  );
  handleAppIpc(
    "collaboration:history",
    wrapIpcHandlerWithEvent(async (event, before?: number, query?: string, forSharing = false) => {
      const history = browse(event);
      if (forSharing) {
        const page = await history.page(before, query);
        return { ...page, items: page.items.filter((row) => !/^wiki\//i.test(row.file)) };
      }
      const store = local(history);
      const matched = query?.trim() ? await store.list(query) : [];
      const page = await history.page(before, query, new Set(matched.map((row) => row.groupId)));
      const ids = new Set(page.items.filter((row) => row.origin === "codex").map((row) => row.groupId));
      if (ids.size) {
        const titles = new Map((await store.list("", ids)).map((row) => [row.groupId, row.title]));
        for (const row of page.items) row.goal = titles.get(row.groupId) || row.goal;
      }
      requireInput(browse(event) === history);
      return page;
    })
  );
  handleAppIpc(
    "collaboration:conversations",
    wrapIpcHandlerWithEvent(async (event, query: string) => {
      const history = browse(event);
      const entries = await local(history).list(query);
      requireInput(browse(event) === history);
      return entries;
    })
  );
  handleAppIpc(
    "collaboration:conversation",
    wrapIpcHandlerWithEvent(async (event, groupId: string, action: ConversationAction) => {
      const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
      const valid = () => {
        const scope = getCallerWorkspaceScope(event);
        return scope.workspacePath === workspacePath && scope.workspaceRevision === workspaceRevision;
      };
      return local(browse(event)).act(
        groupId,
        action,
        async (id) => {
          requireInput(validId(id) && valid());
          await shell.openExternal("codex://threads/" + id);
        },
        valid
      );
    })
  );
  handleAppIpc(
    "collaboration:revision",
    wrapIpcHandlerWithEvent(async (event, id: number) => {
      const history = browse(event);
      return history.get(id);
    })
  );
  handleAppIpc(
    "collaboration:restore",
    wrapIpcHandlerWithEvent(async (event, request: RevisionRequest) => {
      const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
      const valid = () => {
        const scope = getCallerWorkspaceScope(event);
        return scope.workspacePath === workspacePath && scope.workspaceRevision === workspaceRevision;
      };
      const history = new NoteHistory(workspacePath);
      let live: string | undefined;
      if (request.chunk) {
        const row = history.get(request.id);
        requireInput(eligible(row.file));
        inspectTarget(workspacePath, row.file);
        requireInput((await hasExactEntryPath(workspacePath, row.file, false)) && valid());
        const pathToNote = resolvePath(event, path.join(workspacePath, row.file), "collaboration:restore");
        requireInput(lstatSync(pathToNote).size <= 4 * 1024 * 1024);
        live = await readText(pathToNote);
      }
      const { file, expected, next, task } = history.restore(request, live);
      await saveVersion(
        event,
        workspacePath,
        valid,
        task,
        { file, before: expected, after: next, reason: "", action: "restore" },
        request.head
      );
      return { file, removed: next === null };
    })
  );
  handleAppIpc(
    "collaboration:start",
    wrapIpcHandlerWithEvent(async (event, request: ShareNotes) => {
      validateScope(request);
      const { sender } = event;
      const ticket = request.requestId ? inbox.find(sender.id, request.requestId) : undefined;
      if (ticket) request.goal = ticket.goal;
      for (const item of active.values()) if (!item.valid()) item.stop();
      requireInput(
        [...active.values()].filter((x) => x.windowId === sender.id).length < maxSessions,
        "Too many sessions"
      );
      const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
      const valid = () => {
        if (sender.isDestroyed() || Date.now() >= review.expires) return false;
        const entry = windowManager.getEntryByWebContents(sender);
        return (
          entry?.workspacePath === workspacePath &&
          entry.workspaceRevision === workspaceRevision &&
          active.get(review.task)?.review === review
        );
      };

      const group = activity(request);
      const abort = new AbortController();
      const historyAccess = new SharedHistory(request, browse(event), local(browse(event)));
      const resources = new SharedResources(
        workspacePath,
        request,
        sampleWorkspace(sender, abort.signal),
        valid,
        historyAccess
      );
      if (request.memory) {
        requireInput(ticket?.thread, "Role access requires an identified request");
        resources.memory = new GrantedMemory(
          new RoleMemory(workspacePath, app.getPath("userData")),
          request.memory,
          () => {
            memoryChanged(workspacePath);
            if (!sender.isDestroyed()) sender.send("collaboration:changed");
          }
        );
      }
      const review = new NoteReview(
        request,
        () => sender.send("collaboration:changed"),
        (file, content, reason, origin) =>
          saveVersion(event, workspacePath, valid, origin ? tracker.group(origin) : group, {
            file,
            before: null,
            after: content,
            reason,
            action: "create"
          }),
        (text, reason, origin) => {
          requireInput(valid());
          // A text reply can repeat private memory even when a file was also shared.
          if (request.scope === "project" || request.memory) return;
          const history = new NoteHistory(workspacePath);
          history
            .begin(origin ? tracker.group(origin) : group, {
              file: "",
              before: null,
              after: text,
              reason,
              action: "reply"
            })
            .commit(null);
        },
        group.groupId,
        path.basename(workspacePath),
        resources
      );
      const tracker = new TurnTracker(workspacePath, request, review, local(browse(event)), valid, () =>
        sender.send("collaboration:changed")
      );
      let disconnect: (() => void) | undefined;
      function stop() {
        if (active.get(review.task)?.review !== review) return;
        active.delete(review.task);
        clearInterval(timer);
        unwatchIfIdle(sender, session.windowId);
        disconnect?.();
        abort.abort();
        tracker.close();
        review.close();
        if (!sender.isDestroyed()) sender.send("collaboration:changed");
      }
      const permissions = async () => {
        const labels = await historyAccess.labels();
        requireInput(valid());
        return {
          ...labels,
          ...(resources.memory ? { memory: resources.memory.receipt } : {}),
          ...(resources.knowledge ? { knowledge: resources.knowledge.names() } : {}),
          files: request.ids,
          references: [...(request.references ?? []), ...(request.documents ?? [])],
          includeNewFiles: !!request.includeNewFiles,
          saveConversation: !!request.saveConversation
        };
      };
      const session = { windowId: sender.id, ready: false, review, valid, stop, activity: group, tracker, permissions };
      active.set(review.task, session);
      watchWindow(sender);
      const timer = setInterval(() => {
        if (valid()) return;
        stop();
        if (!sender.isDestroyed()) sender.send("collaboration:changed");
      }, 1000);
      try {
        await historyAccess.prepare();
        requireInput(valid());
        const files = request.scope === "project" ? [] : [...request.ids, ...(request.references ?? [])];
        for (let pos = 0; pos < files.length; pos += 16) {
          const ids = files.slice(pos, pos + 16);
          // Refuse oversized entries before the workspace reader allocates their contents.
          for (const id of ids) {
            const entry = resolvePath(event, path.join(workspacePath, id), "collaboration:start");
            const stat = lstatSync(entry);
            requireInput(stat.isFile() && stat.size <= 2 * 1024 * 1024, "Invalid or oversized Markdown note");
          }
          const batch = await workspaceManager.readSearchBatch(workspacePath, ids);
          requireInput(valid());
          batch.forEach((body, i) => {
            requireInput(body !== null, "Unable to read all notes");
            review.add(ids[i], body);
          });
        }
        if (request.knowledge) {
          resources.knowledge = await new KnowledgeLibraries(workspacePath, app.getPath("userData")).share(
            request.knowledge,
            new Set([...files, ...(request.documents ?? [])])
          );
          requireInput(valid());
        }
        // Bind before any asynchronous tool work. Copied invitations have no
        // requester until first use. The terminal and MCP cannot share a grant.
        let consumer = ticket?.owner;
        disconnect = await openBridge(review, valid, (method, args, origin, owner) => {
          requireInput(
            session.ready && (owner === undefined || (typeof owner === "string" && /^[a-f0-9]{64}$/.test(owner))),
            "Access denied"
          );
          if (request.memory) requireInput(isInvocation(origin) && origin.threadId === ticket?.thread, "Access denied");
          const client = owner === undefined ? "cli" : owner;
          consumer ??= client;
          requireInput(consumer === client, "Access denied");
          if (!review.claimed) {
            review.claimed = true;
            sender.send("collaboration:changed");
          }
          return tracker.dispatch(method, args, origin);
        });
        if (!valid()) {
          disconnect();
          throw new Error("Task closed");
        }
        if (ticket) inbox.approve(sender.id, ticket.id, review.task, valid);
        session.ready = true;
        sender.send("collaboration:changed");
        return review.snapshot();
      } catch (error) {
        stop();
        throw error;
      }
    }, "COLLAB_START_FAILED")
  );
  handleAppIpc(
    "collaboration:inbox",
    wrapIpcHandlerWithEvent(async (event) => {
      const sessions: import("@shared/collaboration").ReviewSession[] = [];
      for (const item of active.values()) {
        if (item.windowId !== event.sender.id) continue;
        if (!item.valid()) item.stop();
        else if (item.ready) sessions.push(item.review.snapshot());
      }
      return { sessions, requests: inbox.list(event.sender.id) };
    })
  );
  handleAppIpc(
    "collaboration:deny",
    wrapIpcHandlerWithEvent(async (event, id: string) => inbox.deny(event.sender.id, id))
  );
  handleAppIpc(
    "collaboration:permissions",
    wrapIpcHandlerWithEvent(async (event, task: string) => {
      const session = sessionFor(event.sender.id, task);
      requireInput(session);
      return session.permissions();
    })
  );
  handleAppIpc(
    "collaboration:preview",
    wrapIpcHandlerWithEvent(async (event, task: string, id: number) => {
      const session = sessionFor(event.sender.id, task);
      requireInput(session && session.valid() && session.review.task === task);
      return session.review.preview(id);
    })
  );
  handleAppIpc(
    "collaboration:stop",
    wrapIpcHandlerWithEvent(async (event, task: string) => {
      const session = sessionFor(event.sender.id, task);
      if (session?.review.task === task) session.stop();
    })
  );
  handleAppIpc(
    "collaboration:decide",
    wrapIpcHandlerWithEvent(async (event, action: ReviewAction) => {
      const session = sessionFor(event.sender.id, action.task);
      requireInput(session && session.valid());
      const { workspacePath } = getCallerWorkspaceScope(event);
      const proposal = session.review.snapshot().proposals.find((p) => p.id === action.id);
      requireInput(proposal);
      await session.review.decide(action, (file, expected, next) =>
        saveVersion(
          event,
          workspacePath,
          session.valid,
          action.decision === "undo"
            ? activity({ scope: "workspace", ids: [file], folder: "" })
            : proposal.origin
              ? session.tracker.group(proposal.origin)
              : session.activity,
          {
            file,
            before: expected,
            after: next,
            reason: proposal.reason,
            action: action.decision === "undo" ? "undo" : expected === null ? "create" : "edit"
          }
        )
      );
      return session.review.snapshot();
    }, "COLLAB_DECISION_FAILED")
  );
}
