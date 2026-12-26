import path from "node:path";
import { app } from "electron";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { manageConnection } from "./connection";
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
import type { ConnectionAction, ReviewAction, ShareNotes } from "@shared/collaboration";
import { requireInput } from "./notebook";
import { NoteReview, validateScope } from "./review";
import { openBridge } from "./bridge";

type ResolvePath = (event: Electron.IpcMainInvokeEvent, file: string, operation: string) => string;
interface ActiveTask {
  review: NoteReview;
  valid: () => boolean;
  stop: () => void;
}
const active = new Map<number, ActiveTask>();

let changing = false;
export function registerCollaborationHandlers(resolvePath: ResolvePath) {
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
      const review = new NoteReview(request, () => sender.send("collaboration:changed"));
      let disconnect: (() => void) | undefined;
      function stop() {
        if (active.get(key)?.review !== review) return;
        active.delete(key);
        clearInterval(timer);
        sender.removeListener("destroyed", stop);
        sender.removeListener("did-navigate", stop);
        sender.removeListener("render-process-gone", stop);
        disconnect?.();
        review.close();
      }
      active.set(key, { review, valid, stop });
      sender.once("destroyed", stop);
      sender.once("did-navigate", stop);
      sender.once("render-process-gone", stop);
      const timer = setInterval(() => {
        if (valid()) return;
        stop();
        if (!sender.isDestroyed()) sender.send("collaboration:changed");
      }, 1000);
      try {
        const files = [...request.ids, ...(request.references ?? [])];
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
        disconnect = await openBridge(review, valid);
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
      await session.review.decide(action, async (file, expected, next) => {
        const resolve = () => resolvePath(event, path.join(workspacePath, file), "collaboration:decide");
        const target = resolve();
        if (expected === null) {
          requireInput(next !== null);
          const parent = path.posix.dirname(file);
          requireInput(parent === "." || (await hasExactEntryPath(workspacePath, parent, true)), "Folder moved");
          requireInput(session.valid() && target === resolve() && lstatSync(path.dirname(target)).isDirectory());
          await fileSystem.createFile(target, next);
          return;
        }
        requireInput(await hasExactEntryPath(workspacePath, file, false), "Note moved");
        requireInput(lstatSync(target).isFile() && (await readText(target)) === expected, "Note has changed");
        requireInput(session.valid() && target === resolve() && lstatSync(target).isFile());
        if (next === null) await fileSystem.deleteFile(target);
        else await writeExistingFile(target, next, expected);
      });
      return session.review.snapshot();
    }, "COLLAB_DECISION_FAILED")
  );
}
