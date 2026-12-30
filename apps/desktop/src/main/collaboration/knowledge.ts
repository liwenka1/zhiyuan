import { app, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KnowledgeRequest, KnowledgeSearch, KnowledgeState, KnowledgeView } from "@shared/knowledge";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import { windowManager } from "../window-manager";
import type { Activity, Entry } from "./history";
import { sampleWorkspace } from "./resources";
import { KnowledgeLibraries } from "./knowledge-libraries";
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
  libraries: KnowledgeLibraries;
  jobs: Map<string, Work>;
  valid: () => boolean;
  life: AbortController;
};
type Work = {
  job?: AbortController;
  running?: KnowledgeState["running"];
  error?: string;
};
const panels = new Map<number, Panel>();
const writing = new Set<string>();
export function cancelKnowledge() {
  for (const p of panels.values()) for (const work of p.jobs.values()) work.job?.abort();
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
  const panel: Panel = {
    libraries: new KnowledgeLibraries(workspacePath, app.getPath("userData")),
    jobs: new Map(),
    valid,
    life
  };
  const stop = () => life.abort();
  const timer = setInterval(() => {
    if (!valid()) stop();
  }, 500);
  life.signal.addEventListener(
    "abort",
    () => {
      clearInterval(timer);
      for (const work of panel.jobs.values()) work.job?.abort();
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
export function notifyLibraryRepair(root: string) {
  requireInput(
    !writing.has(root) &&
      ![...panels.values()].some(
        (panel) => panel.libraries.root === root && [...panel.jobs.values()].some((w) => w.job)
      ),
    "Busy"
  );
  notify(root);
}
export function registerKnowledge(save: Save) {
  handleAppIpc(
    "collaboration:knowledgeLibraries",
    wrapIpcHandlerWithEvent(async (event) => {
      const { workspacePath } = getCallerWorkspaceScope(event);
      return new KnowledgeLibraries(workspacePath, app.getPath("userData")).directory().filter((lib) => !lib.problem);
    })
  );
  handleAppIpc(
    "collaboration:knowledgeSearch",
    wrapIpcHandlerWithEvent(async (event, query: KnowledgeSearch) => {
      const panel = panelFor(event);
      const result = await panel.libraries.search(query, reader(event, panel));
      requireInput(panel.valid());
      return result;
    })
  );
  handleAppIpc(
    "collaboration:knowledge",
    wrapIpcHandlerWithEvent(async (event, action: KnowledgeRequest) => {
      const panel = panelFor(event);
      const { libraries, valid, jobs } = panel;
      const root = libraries.root;
      const read = reader(event, panel);
      const view = async (library: string): Promise<KnowledgeView> => {
        const directory = libraries
          .directory()
          .map((lib) => ({ ...lib, running: !!jobs.get(lib.id)?.running, failed: !!jobs.get(lib.id)?.error }));
        const current = directory.find((lib) => lib.id === library);
        requireInput(library === "all" || current, "Library unavailable");
        const state =
          !current || current.problem
            ? { sources: [], topics: [], drafts: [] }
            : await libraries.get(library).view(read);
        requireInput(valid());
        const work = jobs.get(library);
        return { ...state, library, libraries: directory, running: work?.running, error: work?.error };
      };
      let library = action.library;
      if (action.type === "list") {
        let list;
        try {
          list = libraries.list();
        } catch {
          const registryIssue = libraries.problem()?.issue;
          requireInput(registryIssue);
          return {
            library: "",
            libraries: [],
            sources: [],
            topics: [],
            drafts: [],
            registryIssue
          } satisfies KnowledgeView;
        }
        return view(library === "all" || list.some((v) => v.id === library) ? library : list[0].id);
      }
      const related = () => [...panels.values()].filter((other) => other.libraries.root === root);
      if (action.type === "create" || action.type === "rename" || action.type === "delete") {
        requireInput(!writing.has(root), "Busy");
        if (action.type === "create") library = libraries.create(action.name);
        else if (action.type === "rename") libraries.rename(library, action.name);
        else {
          const removed = library;
          library = libraries.delete(removed);
          for (const other of related()) {
            other.jobs.get(removed)?.job?.abort();
            other.jobs.delete(removed);
          }
        }
        notify(root);
        return view(library);
      }
      const store = libraries.get(library);
      if (action.type !== "stop" && action.type !== "dismiss") store.describe();
      const p: Work = jobs.get(library) ?? {};
      jobs.set(library, p);
      switch (action.type) {
        case "dismiss":
          p.error = undefined;
          break;
        case "stop":
          p.job?.abort();
          p.running = undefined;
          break;
        case "open": {
          requireInput(validId(action.thread));
          const state = await view(library);
          requireInput(state.running?.thread === action.thread || state.drafts.some((d) => d.thread === action.thread));
          await shell.openExternal("codex://threads/" + action.thread);
          break;
        }
        case "start": {
          const { job } = action;
          requireInput(!p.job && !writing.has(root) && Array.isArray(job.files));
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
              if (valid()) libraries.get(library).stage(job, result, libraries.reserved());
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
                for (const other of related()) {
                  const work = other.jobs.get(library);
                  if (work?.running?.files.some((f) => action.files.includes(f))) work.job?.abort();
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
      return view(library);
    }, "KNOWLEDGE_FAILED")
  );
}
