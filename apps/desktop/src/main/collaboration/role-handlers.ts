import { app } from "electron";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { MemoryAction, Extraction, MemorySource, MemorySeed } from "@shared/role-memory";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { windowManager } from "../window-manager";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import { RoleMemory } from "./role-memory";
import { redact } from "./codex-client";
import { NoteHistory } from "./history";
import { requireInput } from "./notebook";
import { runKnowledgeAgent } from "./knowledge-agent";

const running = new Map<number, AbortController>();
export function cancelMemoryJobs() {
  for (const job of running.values()) job.abort();
}
export function memoryChanged(root: string) {
  for (const e of windowManager.getAllEntries()) {
    if (!e.window.isDestroyed() && e.workspacePath === root) e.window.webContents.send("collaboration:memoryChanged");
  }
}
// The list may show a private conversation title. Only the redacted history
// record, shown for this specific file, may become a model input.
function material(root: string, revision: number, group: string) {
  const row = new NoteHistory(root).get(revision);
  requireInput(row.groupId === group, "Source changed");
  const { goal, reason, before, after, file } = row;
  const stamp = createHash("sha256")
    .update(JSON.stringify([goal, reason, before, after, file]))
    .digest("hex");
  const sections = [goal, reason, before, after].map((text) => redact(text ?? ""));
  return { row, sections, stamp };
}

async function extract(store: RoleMemory, input: Extraction, signal: AbortSignal, valid: () => boolean) {
  const { root } = store;
  const role = input.role && store.role(input.role);
  const { row, sections, stamp } = material(root, input.revision, input.group);
  requireInput(typeof input.includeBody === "boolean" && stamp === input.stamp, "Source changed");
  const selected = sections.slice(0, input.includeBody ? 4 : 2);
  const content = selected.filter(Boolean).join("\n\n");
  requireInput(content.trim() && content.length <= 120000, "Empty or oversized source");
  const lines = selected.flatMap((body, i) =>
    (body.match(/[\s\S]{1,3000}/gu) ?? []).map((text) => ({
      loc: ["Goal", "Reason", "Before", "After"][i],
      text
    }))
  );
  const bundle = app.isPackaged
    ? path.join(process.resourcesPath, "zhiyuan-notes")
    : fileURLToPath(new URL("../../../../skills/zhiyuan-notes", import.meta.url));
  const result = await runKnowledgeAgent({
    documents: [{ file: row.file || "Result", version: String(row.id), lines }],
    job: { files: [], purpose: role ? role.name + " · " + role.brief : "Project", question: false },
    directory: path.join(app.getPath("userData"), "memory-client"),
    adapter: path.join(bundle, "scripts", "zhiyuan.mjs"),
    signal,
    ephemeral: true,
    memory: true,
    progress: () => {}
  });
  signal.throwIfAborted();
  if (input.role) store.role(input.role);
  requireInput(valid() && stamp === material(root, input.revision, input.group).stamp, "Source changed");
  const source: MemorySource = {
    kind: "task",
    group: row.groupId,
    revision: row.id,
    file: row.file || undefined,
    quote: redact(result.citations[0].text)
  };
  if (input.includeBody && row.file)
    source.digest = row.after === null ? "removed" : createHash("sha256").update(row.after).digest("hex");
  store.suggest({ title: redact(result.title), text: redact(result.body) }, role?.id ?? null, source);
}
export function registerRoleHandlers() {
  handleAppIpc(
    "collaboration:memorySource",
    wrapIpcHandlerWithEvent(async (event, expected: string, revision: number, group: string): Promise<MemorySeed> => {
      const { workspacePath: root } = getCallerWorkspaceScope(event);
      requireInput(root === expected, "Workspace changed");
      const { row, sections, stamp } = material(root, revision, group);
      const [goal, reason, before, after] = sections;
      return {
        title: (goal || reason || row.file).split("\n")[0].trim().slice(0, 100),
        text: [goal, reason].filter(Boolean).join("\n\n"),
        source: { kind: "task", group, revision, file: row.file || undefined },
        preview: { stamp, before, after }
      };
    }, "MEMORY_SOURCE_FAILED")
  );
  handleAppIpc(
    "collaboration:memory",
    wrapIpcHandlerWithEvent(async (event, expected: string, action: MemoryAction) => {
      const { workspacePath: root, workspaceRevision } = getCallerWorkspaceScope(event);
      requireInput(root === expected, "Workspace changed");
      const sender = event.sender;
      const valid = () =>
        !sender.isDestroyed() && windowManager.getEntryByWebContents(sender)?.workspaceRevision === workspaceRevision;
      const store = new RoleMemory(root, app.getPath("userData"));
      if (action.type === "cancel") {
        running.get(sender.id)?.abort();
        return store.list();
      }
      if (action.type === "extract") {
        const id = sender.id;
        requireInput(!running.has(id), "Extraction in progress");
        const job = new AbortController();
        running.set(id, job);
        const poll = setInterval(() => {
          if (!valid()) job.abort();
        }, 250);
        const timeout = setTimeout(() => job.abort(), 180000);
        const stop = () => job.abort();
        sender.once("did-navigate", stop);
        sender.once("destroyed", stop);
        try {
          await extract(store, action.input, job.signal, valid);
          requireInput(valid());
          memoryChanged(root);
          return store.list();
        } finally {
          clearInterval(poll);
          clearTimeout(timeout);
          sender.off("did-navigate", stop);
          sender.off("destroyed", stop);
          running.delete(id);
        }
      }
      const result = store.change(action);
      if (action.type !== "list") memoryChanged(root);
      return result;
    }, "MEMORY_FAILED")
  );
}
