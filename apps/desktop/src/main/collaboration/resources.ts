import { checkMemoryShare, type GrantedMemory } from "./role-memory";
import type { KnowledgeLibraries } from "./knowledge-libraries";
import { randomUUID } from "node:crypto";
import { isMaterial, maxDocuments, type ShareNotes, type WorkspaceSample } from "@shared/collaboration";
import { validateHistory, type SharedHistory } from "./shared-history";
import { inspectTarget } from "../git/restore";
import { numberArg, requireInput } from "./notebook";

type ReadSample = (input: WorkspaceSample) => Promise<unknown>;
type Pending = { sender: Electron.WebContents; finish: (response?: unknown) => void };
const pending = new Map<string, Pending>();

export function onSampled(event: Electron.IpcMainEvent, id: string, response: unknown) {
  const item = pending.get(id);
  if (item && item.sender === event.sender) item.finish(response);
}

// Samples belong to a single window and grant. Never poll other windows or
// forward an agent-provided path, selector or script into a renderer.
export function sampleWorkspace(sender: Electron.WebContents, signal: AbortSignal): ReadSample {
  return (input) =>
    new Promise((resolve) => {
      if (signal.aborted || sender.isDestroyed() || pending.size >= 16) return resolve(undefined);
      const id = randomUUID();
      const cancel = () => finish();
      const timeout = setTimeout(cancel, 24000);
      function finish(response?: unknown) {
        signal.removeEventListener("abort", cancel);
        clearTimeout(timeout);
        pending.delete(id);
        resolve(response);
      }
      pending.set(id, { sender, finish });
      signal.addEventListener("abort", cancel, { once: true });
      try {
        sender.send("collaboration:sample", id, input);
      } catch {
        cancel();
      }
    });
}

export function validateResources(share: ShareNotes) {
  validateHistory(share);
  if (share.memory !== undefined) {
    requireInput(share.requestId);
    checkMemoryShare(share.memory);
  }
  requireInput(
    share.knowledge === undefined ||
      (Array.isArray(share.knowledge) &&
        share.knowledge.length > 0 &&
        share.knowledge.length <= 100 &&
        share.knowledge.every((id) => typeof id === "string") &&
        new Set(share.knowledge).size === share.knowledge.length)
  );
  requireInput(!share.knowledge || !["selection", "project"].includes(share.scope));
  const files = share.documents ?? [];
  requireInput(Array.isArray(files) && files.length <= maxDocuments && new Set(files).size === files.length);
  requireInput(files.every((file) => typeof file === "string" && isMaterial(file)));
  requireInput(share.liveContext === undefined || typeof share.liveContext === "boolean");
  requireInput(!share.liveContext || share.scope !== "selection");
}

export class SharedResources {
  private busy = false;
  memory?: GrantedMemory;
  knowledge?: Awaited<ReturnType<KnowledgeLibraries["share"]>>;
  private documents: { ref: string; file: string; identity: string }[];
  private files: string[];

  constructor(
    private root: string,
    private share: ShareNotes,
    private sample: ReadSample,
    private valid: () => boolean,
    private history?: SharedHistory
  ) {
    validateResources(share);
    this.documents = (share.documents ?? []).map((file, i) => {
      const { identity, exists } = inspectTarget(root, file);
      requireInput(exists);
      return { ref: "d" + (i + 1), file, identity };
    });
    this.files = [...share.ids, ...(share.references ?? [])];
  }

  catalog() {
    return {
      ...(this.memory ? { memory: this.memory.catalog() } : {}),
      history: this.history?.catalog(),
      ...(this.knowledge ? { knowledge: this.knowledge.names() } : {}),
      liveContext: !!this.share.liveContext,
      documents: this.documents.map(({ ref, file }) => ({ ref, file }))
    };
  }

  async read(method: string, args: Record<string, unknown>) {
    requireInput(this.valid() && !this.busy, "Resource busy or unavailable");
    this.busy = true;
    try {
      const offset = numberArg(args.offset, 0, 0);
      if (method === "knowledge") {
        requireInput(this.knowledge, "Knowledge not shared");
        return this.knowledge.read(args);
      }
      if (method === "history") {
        requireInput(this.history, "History not shared");
        const result = await this.history.read(args);
        requireInput(this.valid(), "Access revoked");
        return result;
      }
      if (method === "context") {
        requireInput(this.share.liveContext, "Live context not shared");
        const documents = this.documents.map((x) => x.file);
        const data = (await this.sample({ kind: "context", files: this.files, documents, offset })) as
          | { file?: string }
          | undefined;
        requireInput(this.valid() && data, "Context unavailable");
        if (!data.file || (!this.files.includes(data.file) && !documents.includes(data.file)))
          return { inScope: false };
        return { ...data, inScope: true, document: this.documents.find((d) => d.file === data.file)?.ref };
      }
      requireInput(method === "document");
      const doc = this.documents.find((d) => d.ref === args.ref);
      requireInput(doc, "Document not shared");
      const unchanged = () => inspectTarget(this.root, doc.file).identity === doc.identity;
      requireInput(unchanged(), "Document changed. Share it again.");
      const result = await this.sample({
        kind: "document",
        file: doc.file,
        offset,
        page: numberArg(args.page, 1),
        sheet: numberArg(args.sheet, 1),
        start: numberArg(args.start, 1),
        count: numberArg(args.count, 20, 1, 100),
        column: numberArg(args.column, 1),
        columns: numberArg(args.columns, 12, 1, 50)
      });
      requireInput(
        this.valid() && unchanged() && result && typeof result === "object",
        "Document unavailable, changed or unreadable"
      );
      return { ...result, ref: doc.ref, file: doc.file };
    } finally {
      this.busy = false;
    }
  }
}
