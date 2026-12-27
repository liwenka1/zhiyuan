import path from "node:path";
import { app, shell } from "electron";
import { Conversations } from "./conversations";
import { TurnTracker } from "./turn-tracker";
import { eligible } from "./project-evidence";
import { inspectTarget } from "../git/restore";
import { validId } from "./codex-client";
import type { ConversationAction } from "@shared/collaboration";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { manageConnection } from "./connection";
import { writeFile } from "node:fs/promises";
import { NoteHistory, activity, fileIdentity, type Activity } from "./history";
import { lstatSync } from "node:fs";
import { hasExactEntryPath } from "../workspace/exact-entry-path";
import { readText } from "../file-system/text";
import { fileSystem } from "../file-system";
import { writeExistingFile } from "../file-system/guarded-write";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { workspaceManager } from "../workspace";
import { windowManager } from "../window-manager";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import type { ConnectionAction, ReviewAction, ShareNotes, Revision, RevisionRequest } from "@shared/collaboration";
import { requireInput } from "./notebook";
import { NoteReview, validateScope } from "./review";
import { openBridge } from "./bridge";

type ResolvePath = (event: Electron.IpcMainInvokeEvent, file: string, operation: string) => string;
interface ActiveTask {
  review: NoteReview;
  activity: Activity;
  tracker: TurnTracker;
  valid: () => boolean;
  stop: () => void;
}
const active = new Map<number, ActiveTask>();

let changing = false;
export function registerCollaborationHandlers(resolvePath: ResolvePath) {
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
    "collaboration:history",
    wrapIpcHandlerWithEvent(async (event, before?: number, query?: string) => {
      const history = browse(event);
      const store = local(history);
      const matched = query?.trim() ? await store.list(query) : [];
      const page = history.list(before, query, new Set(matched.map((row) => row.groupId)));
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
    "collaboration:connection",
    wrapIpcHandlerWithEvent(async (_event, action: ConnectionAction) => {
      requireInput(["status", "connect", "disconnect", "test", "repair"].includes(action));
      const home = homedir();
      const paths = {
        home,
        codexHome: path.resolve(process.env.CODEX_HOME || path.join(home, ".codex")),
        executable: process.execPath,
        bundle: app.isPackaged
          ? path.join(process.resourcesPath, "zhiyuan-notes")
          : fileURLToPath(new URL("../../../../skills/zhiyuan-notes", import.meta.url))
      };
      if (action === "status") return manageConnection(paths, action);
      requireInput(!changing, "Connection change in progress");
      changing = true;
      try {
        const result = await manageConnection(paths, action);
        if (action === "disconnect" && result.state === "available") {
          for (const [key, session] of active) {
            session.stop();
            const sender = windowManager
              .getAllEntries()
              .find((e) => !e.window.isDestroyed() && e.window.webContents.id === key);
            sender?.window.webContents.send("collaboration:changed");
          }
        }
        if (action !== "test")
          for (const entry of windowManager.getAllEntries()) {
            if (!entry.window.isDestroyed()) entry.window.webContents.send("collaboration:connectionChanged");
          }
        return result;
      } finally {
        changing = false;
      }
    }, "CONNECTION_FAILED")
  );
  handleAppIpc(
    "collaboration:start",
    wrapIpcHandlerWithEvent(async (event, request: ShareNotes) => {
      validateScope(request);
      const { sender } = event;
      const key = sender.id;
      const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
      const valid = () => {
        if (sender.isDestroyed() || Date.now() >= review.expires) return false;
        const entry = windowManager.getEntryByWebContents(sender);
        return (
          entry?.workspacePath === workspacePath &&
          entry.workspaceRevision === workspaceRevision &&
          active.get(key)?.review === review
        );
      };
      if (!active.get(key)?.valid()) active.get(key)?.stop();
      requireInput(!active.has(key), "Task already active");
      const group = activity(request);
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
          // Project replies stay in the live inbox. Free text must not create portable project history.
          if (request.scope === "project") return;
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
        path.basename(workspacePath)
      );
      const tracker = new TurnTracker(workspacePath, request, review, local(browse(event)), valid, () =>
        sender.send("collaboration:changed")
      );
      let disconnect: (() => void) | undefined;
      function stop() {
        if (active.get(key)?.review !== review) return;
        active.delete(key);
        clearInterval(timer);
        sender.removeListener("destroyed", stop);
        sender.removeListener("did-navigate", stop);
        sender.removeListener("render-process-gone", stop);
        disconnect?.();
        tracker.close();
        review.close();
      }
      active.set(key, { review, valid, stop, activity: group, tracker });
      sender.once("destroyed", stop);
      sender.once("did-navigate", stop);
      sender.once("render-process-gone", stop);
      const timer = setInterval(() => {
        if (valid()) return;
        stop();
        if (!sender.isDestroyed()) sender.send("collaboration:changed");
      }, 1000);
      try {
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
        disconnect = await openBridge(review, valid, (method, args, origin) => tracker.dispatch(method, args, origin));
        if (!valid()) {
          disconnect();
          throw new Error("Task closed");
        }
        return review.snapshot();
      } catch (error) {
        stop();
        throw error;
      }
    }, "COLLAB_START_FAILED")
  );
  handleAppIpc(
    "collaboration:get",
    wrapIpcHandlerWithEvent(async (event) => {
      const session = active.get(event.sender.id);
      if (!session?.valid()) {
        session?.stop();
        return null;
      }
      return session.review.snapshot();
    })
  );
  handleAppIpc(
    "collaboration:preview",
    wrapIpcHandlerWithEvent(async (event, task: string, id: number) => {
      const session = active.get(event.sender.id);
      requireInput(session && session.valid() && session.review.task === task);
      return session.review.preview(id);
    })
  );
  handleAppIpc(
    "collaboration:stop",
    wrapIpcHandlerWithEvent(async (event, task: string) => {
      const session = active.get(event.sender.id);
      if (session?.review.task === task) session.stop();
    })
  );
  handleAppIpc(
    "collaboration:decide",
    wrapIpcHandlerWithEvent(async (event, action: ReviewAction) => {
      const session = active.get(event.sender.id);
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
