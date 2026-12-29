import { app, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KnowledgeAction, KnowledgeQuery, KnowledgeState } from "@shared/knowledge";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import { windowManager } from "../window-manager";
import type { Activity, Entry } from "./history";
import { sampleWorkspace } from "./resources";
import { KnowledgeStore } from "./knowledge-store";
import { runKnowledgeAgent } from "./knowledge-agent";
import { validId } from "./codex-client";
import { requireInput, RequestError } from "./notebook";

type Save = (
  event: Electron.IpcMainInvokeEvent,
  root: string,
  valid: () => boolean,
  task: Activity,
  entry: Entry
) => Promise<void>;
type Panel = {
  store: KnowledgeStore;
  valid: () => boolean;
  life: AbortController;
  job?: AbortController;
  running?: KnowledgeState["running"];
  error?: string;
};
const panels = new Map<number, Panel>();
const writing = new Set<string>();
export function cancelKnowledge() {
  for (const p of panels.values()) p.job?.abort();
}
function notify(root: string) {
  for (const e of windowManager.getAllEntries()) {
    if (!e.window.isDestroyed() && e.workspacePath === root)
      e.window.webContents.send("collaboration:knowledgeChanged");
  }
}
function panelFor(event: Electron.IpcMainInvokeEvent) {
  const { sender } = event;
  const old = panels.get(sender.id);
  if (old?.valid()) return old;
  old?.life.abort();
  const { workspacePath, workspaceRevision } = getCallerWorkspaceScope(event);
  const life = new AbortController();
  const valid = () => {
    if (sender.isDestroyed() || life.signal.aborted) return false;
    const entry = windowManager.getEntryByWebContents(sender);
    return entry?.workspacePath === workspacePath && entry.workspaceRevision === workspaceRevision;
  };
  const id = sender.id;
  const panel: Panel = { store: new KnowledgeStore(workspacePath, app.getPath("userData")), valid, life };
  const stop = () => life.abort();
  const timer = setInterval(() => {
    if (!valid()) stop();
  }, 500);
  life.signal.addEventListener(
    "abort",
    () => {
      clearInterval(timer);
      panel.job?.abort();
      panels.delete(id);
      sender.off("destroyed", stop);
      sender.off("did-navigate", stop);
      sender.off("render-process-gone", stop);
    },
    { once: true }
  );
  sender.once("destroyed", stop);
  sender.once("did-navigate", stop);
  sender.once("render-process-gone", stop);
  panels.set(id, panel);
  return panel;
}
function reader(event: Electron.IpcMainInvokeEvent, panel: Panel) {
  const sample = sampleWorkspace(event.sender, panel.life.signal);
  return (file: string) => {
    requireInput(panel.valid());
    return sample({ kind: "knowledge", file });
  };
}
export function registerKnowledge(save: Save) {
  handleAppIpc(
    "collaboration:knowledgeSearch",
    wrapIpcHandlerWithEvent(async (event, query: KnowledgeQuery) => {
      const panel = panelFor(event);
      const result = await panel.store.search(query, reader(event, panel));
      requireInput(panel.valid());
      return result;
    })
  );
  handleAppIpc(
    "collaboration:knowledge",
    wrapIpcHandlerWithEvent(async (event, action: KnowledgeAction) => {
      const p = panelFor(event);
      const { store, valid } = p;
      const root = store.root;
      const read = reader(event, p);
      const view = async () => {
        const state = await store.view(read);
        requireInput(valid());
        return { ...state, running: p.running, error: p.error };
      };
      switch (action.type) {
        case "list":
          break;
        case "dismiss":
          p.error = undefined;
          break;
        case "stop":
          p.job?.abort();
          p.running = undefined;
          break;
        case "open": {
          requireInput(validId(action.thread));
          const state = await view();
          requireInput(state.running?.thread === action.thread || state.drafts.some((d) => d.thread === action.thread));
          await shell.openExternal("codex://threads/" + action.thread);
          break;
        }
        case "start": {
          const { job } = action;
          requireInput(!p.job && Array.isArray(job.files));
          const control = new AbortController();
          const signal = AbortSignal.any([control.signal, AbortSignal.timeout(8 * 60 * 1000)]);
          p.error = undefined;
          p.running = { purpose: job.purpose, step: "preparing", files: job.files.map((f) => f.file) };
          p.job = control;
          const execute = async () => {
            try {
              const documents = await store.prepare(job, read);
              requireInput(valid());
              signal.throwIfAborted();
              const bundle = app.isPackaged
                ? path.join(process.resourcesPath, "zhiyuan-notes")
                : fileURLToPath(new URL("../../../../skills/zhiyuan-notes", import.meta.url));
              const result = await runKnowledgeAgent({
                job,
                documents,
                signal,
                adapter: path.join(bundle, "scripts", "zhiyuan.mjs"),
                directory: path.join(app.getPath("userData"), "wiki-client"),
                progress: (step, thread) => {
                  if (p.running && (p.running.step !== step || p.running.thread !== thread)) {
                    p.running = { ...p.running, step, thread };
                    notify(root);
                  }
                }
              });
              signal.throwIfAborted();
              if (valid()) store.stage(job, result);
            } catch (error) {
              if (!control.signal.aborted)
                p.error = signal.aborted
                  ? "Timeout"
                  : error instanceof RequestError
                    ? error.message
                    : "Invalid response";
            } finally {
              p.job = undefined;
              p.running = undefined;
              if (valid()) notify(root);
            }
          };
          void execute();
          break;
        }
        case "add":
        case "remove":
        case "relink":
        case "forget":
        case "reject":
        case "apply": {
          requireInput(!writing.has(root), "Busy");
          writing.add(root);
          try {
            if (action.type === "apply") {
              await store.apply(
                action.id,
                (task, entry, unchanged) => save(event, root, () => valid() && unchanged(), task, entry),
                action.replacement
              );
              event.sender.send("collaboration:changed");
            } else if (action.type === "relink") await store.relink(action.old, action.file);
            else if (action.type === "forget") store.forget(action.file);
            else if (action.type === "reject") store.reject(action.id);
            else if (action.type === "add" || action.type === "remove") {
              if (action.type === "remove") {
                for (const other of panels.values()) {
                  if (other.store.root === root && other.running?.files.some((f) => action.files.includes(f)))
                    other.job?.abort();
                }
              }
              store.select(action.files, action.type === "add");
            }
          } finally {
            writing.delete(root);
          }
          notify(root);
          break;
        }
        default:
          throw new RequestError("Invalid request");
      }
      return view();
    }, "KNOWLEDGE_FAILED")
  );
}
