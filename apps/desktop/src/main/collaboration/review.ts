import { randomBytes } from "node:crypto";
import path from "node:path";
import type { ReviewAction, ReviewSession, ShareNotes, Suggestion } from "@shared/collaboration";
import { isValidWorkspaceEntryName } from "@shared/file-name";
import { workspaceFileKind } from "@shared/workspace-files";
import { MAX_WORKSPACE_DEPTH, isIgnoredWorkspaceDirectory } from "@shared/workspace-policy";
import { Notebook, numberArg, RequestError, requireInput } from "./notebook";

export function validateScope(share: ShareNotes) {
  const { scope, ids, folder, selection, references = [] } = share;
  requireInput(["note", "selection", "folder", "workspace"].includes(scope) && typeof folder === "string");
  requireInput(
    Array.isArray(ids) && Array.isArray(references) && ids.length > 0 && ids.length + references.length <= 2000
  );
  const all = [...ids, ...references];
  requireInput(new Set(all).size === all.length);
  requireInput(!references.length || scope === "note" || scope === "selection");
  if (scope === "workspace") requireInput(!folder);
  if (scope === "folder") requireInput(folder.length > 0);
  if (scope === "note" || scope === "selection") requireInput(ids.length === 1);
  requireInput(
    scope === "selection"
      ? !!selection &&
          typeof selection.text === "string" &&
          selection.text.length > 0 &&
          Number.isSafeInteger(selection.from) &&
          selection.from >= 0
      : selection === undefined
  );
  for (const [i, file] of all.entries()) {
    requireInput(typeof file === "string" && !/[\\\0]/.test(file) && workspaceFileKind(file) === "markdown");
    const segments = file.split("/");
    const name = segments.pop();
    requireInput(
      name &&
        !name.startsWith(".") &&
        segments.length <= MAX_WORKSPACE_DEPTH &&
        segments.every((s) => s && !isIgnoredWorkspaceDirectory(s) && s !== "..")
    );
    requireInput(
      i >= ids.length ||
        scope === "workspace" ||
        (scope === "folder" ? file.startsWith(folder + "/") : segments.join("/") === folder)
    );
  }
}

export type Persist = (file: string, expected: string | null, next: string | null) => Promise<void>;
type Snapshot = { raw: string; from: number; end: number };
type History = { id: number; offset: number; removed: string; inserted: string };
const lf = (s: string) => s.replace(/\r\n?/g, "\n");
function rawIndex(raw: string, normalizedOffset: number) {
  let p = 0;
  for (let i = 0; i < normalizedOffset; i++) {
    if (raw[p] === "\r" && raw[p + 1] === "\n") p++;
    p++;
  }
  return p;
}
function uniqueIndex(text: string, original: string) {
  const index = text.indexOf(original);
  return index < 0 || text.indexOf(original, index + 1) !== -1 ? -1 : index;
}
function safeText(value: unknown, max: number, empty = false): asserts value is string {
  requireInput(
    typeof value === "string" &&
      value.length <= max &&
      !value.includes("\0") &&
      !/[\uD800-\uDFFF]/u.test(value) &&
      (empty || value.trim()),
    "Missing or oversized text"
  );
}

// Filesystem operations exist only on decide(), which is reachable from the trusted window.
export class NoteReview {
  readonly task = randomBytes(24).toString("hex");
  readonly expires = Date.now() + 60 * 60 * 1000;
  private index = new Notebook();
  private files = new Map<string, Snapshot>();
  private history = new Map<string, History[]>();
  private proposals: Suggestion[] = [];
  private anchors = new Map<number, number>();
  private bytes = 0;
  private proposalBytes = 0;
  private busy = false;
  private closed = false;
  constructor(
    private share: ShareNotes,
    private notify: () => void
  ) {}
  add(file: string, raw: string) {
    this.bytes += Buffer.byteLength(raw);
    requireInput(
      this.bytes <= 32 * 1024 * 1024 && raw.length <= 2 * 1024 * 1024 && !raw.includes("\0"),
      "Scope too large or invalid Markdown"
    );
    const sel = this.share.ids[0] === file ? this.share.selection : undefined;
    let from = 0,
      end = raw.length;
    if (sel) {
      requireInput(lf(raw).slice(sel.from, sel.from + sel.text.length) === sel.text, "Selection changed");
      from = rawIndex(raw, sel.from);
      end = rawIndex(raw, sel.from + sel.text.length);
    }
    this.files.set(file, { raw, from, end });
    this.index.set(file, raw.slice(from, end));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.index.close();
    this.files.clear();
    this.history.clear();
    this.proposals = [];
    this.anchors.clear();
  }
  snapshot(): ReviewSession {
    return {
      task: this.task,
      expires: this.expires,
      scope: this.share.scope,
      folder: this.share.folder,
      count: this.index.size,
      referenceCount: this.share.references?.length ?? 0,
      target: this.share.scope === "selection" || this.share.scope === "note" ? this.share.ids[0] : this.share.folder,
      proposals: this.proposals.map((p) => ({ ...p, canUndo: this.history.get(p.file)?.at(-1)?.id === p.id }))
    };
  }
  // Explicit allow-list: callers cannot reflect into methods or pass a path to read.
  call(method: unknown, args: Record<string, unknown>): unknown {
    requireInput(!this.closed && Date.now() < this.expires, "Task closed");
    requireInput(!this.busy, "Review in progress, retry later");
    requireInput(args && typeof args === "object" && !Array.isArray(args));
    const offset = numberArg(args.offset, 0, 0);
    switch (method) {
      case "catalog":
        return {
          scope: this.share.scope,
          outputFolder: this.share.folder,
          count: this.index.size,
          targetFile: this.share.scope === "note" || this.share.scope === "selection" ? this.share.ids[0] : undefined,
          ...this.index.catalog(offset, this.share.references)
        };
      case "read":
        return this.index.read(args);
      case "search":
        return this.index.search(args.query, offset);
      case "inspect":
        return this.index.inspect(args.ref, offset);
      case "status":
        return { expires: this.expires, proposals: this.proposals.map(({ id, file, state }) => ({ id, file, state })) };
      case "draft":
      case "edit":
        return this.submit(method, args);
      default:
        throw new RequestError("Unknown tool");
    }
  }
  private submit(kind: "draft" | "edit", args: Record<string, unknown>) {
    requireInput(this.proposals.length < 100, "Proposal limit reached");
    safeText(args.reason, 500);
    safeText(args.text, 200000, kind === "edit");
    const replacement = lf(args.text);
    let original: string | null = null;
    let anchor = -1;
    let file: string;
    if (kind === "draft") {
      safeText(args.name, 240);
      requireInput(
        isValidWorkspaceEntryName(args.name) &&
          workspaceFileKind(args.name) === "markdown" &&
          Buffer.byteLength(args.name) <= 255,
        "Expected one new Markdown filename"
      );
      file = path.posix.join(this.share.folder, args.name);
      requireInput(!this.files.has(file), "Note already in scope");
    } else {
      const row = this.index.get(args.ref);
      file = row.file;
      requireInput(!this.share.references?.includes(file), "Reference notes are read-only");
      requireInput(row.version === args.version, "Read the latest version");
      safeText(args.original, 200000);
      original = lf(args.original);
      anchor = uniqueIndex(row.body, original);
      requireInput(
        original !== replacement && anchor >= 0,
        "Original must match exactly once and differ from replacement"
      );
    }
    requireInput(
      !this.proposals.some(
        (p) =>
          p.state === "pending" &&
          p.file === file &&
          p.original === original &&
          (original === null || p.replacement === replacement)
      ),
      "Already proposed"
    );
    const sources = args.sources ?? [];
    requireInput(Array.isArray(sources) && sources.length <= 40, "Invalid citations");
    const citations = sources.map((source) => {
      requireInput(source && typeof source === "object");
      const row = this.index.get(source.ref);
      requireInput(source.version === row.version, "Stale citation");
      const lines = row.body.split("\n");
      const line = numberArg(source.line, 0, 1, lines.length);
      requireInput(line && lines[line - 1].trim(), "Cite a nonempty line");
      return { file: row.file, version: row.version, line, excerpt: lines[line - 1].slice(0, 1000) };
    });
    const item: Suggestion = {
      id: this.proposals.length + 1,
      file,
      original,
      replacement,
      reason: args.reason,
      citations,
      state: "pending",
      canUndo: false
    };
    const bytes = Buffer.byteLength(JSON.stringify(item));
    requireInput(this.proposalBytes + bytes <= 4 * 1024 * 1024, "Proposal memory limit reached");
    this.proposalBytes += bytes;
    this.proposals.push(item);
    if (original !== null) this.anchors.set(item.id, anchor);
    this.notify();
    return { id: item.id, file, state: item.state };
  }
  async decide({ task, id, decision }: ReviewAction, persist: Persist) {
    requireInput(!this.busy && !this.closed && task === this.task && Date.now() < this.expires, "Task unavailable");
    const p = this.proposals.find((item) => item.id === id);
    requireInput(p && ["accept", "reject", "undo"].includes(decision));
    const stack = this.history.get(p.file) ?? [];
    const undo = decision === "undo";
    requireInput(undo ? stack.at(-1)?.id === id : p.state === "pending");
    if (decision === "reject") {
      p.state = "rejected";
      return;
    }
    const base = this.files.get(p.file);
    let next: Snapshot | undefined;
    let change: History;
    if (p.original === null) {
      requireInput(undo ? !!base : !base);
      if (!undo) next = { raw: p.replacement, from: 0, end: p.replacement.length };
      change = { id, offset: 0, removed: "", inserted: p.replacement };
    } else {
      requireInput(base);
      const fragment = base.raw.slice(base.from, base.end);
      if (undo) {
        const previous = stack[stack.length - 1];
        change = { id, offset: previous.offset, removed: previous.inserted, inserted: previous.removed };
      } else {
        const i = uniqueIndex(lf(fragment), p.original);
        requireInput(i >= 0 && i === this.anchors.get(id), "Stale proposal");
        const from = rawIndex(fragment, i);
        const removed = fragment.slice(from, rawIndex(fragment, i + p.original.length));
        const inserted = base.raw.includes("\r\n") ? p.replacement.replace(/\n/g, "\r\n") : p.replacement;
        change = { id, offset: base.from + from, removed, inserted };
      }
      const { offset, removed, inserted } = change;
      requireInput(base.raw.slice(offset, offset + removed.length) === removed);
      next = {
        raw: base.raw.slice(0, offset) + inserted + base.raw.slice(offset + removed.length),
        from: base.from,
        end: base.end + inserted.length - removed.length
      };
    }
    this.busy = true;
    try {
      await persist(p.file, base?.raw ?? null, next?.raw ?? null);
      if (this.closed) return;
      if (undo) stack.pop();
      else stack.push(change);
      this.history.set(p.file, stack);
      p.state = undo ? "undone" : "accepted";
      if (next) this.files.set(p.file, next);
      else this.files.delete(p.file);
      const body = next ? next.raw.slice(next.from, next.end) : null;
      this.index.set(p.file, body);
      // Move only disjoint pending ranges. A matching quote elsewhere cannot silently retarget a suggestion.
      const start = base ? lf(base.raw.slice(base.from, change.offset)).length : 0;
      const end = start + lf(change.removed).length;
      const delta = lf(change.inserted).length - (end - start);
      const updated = body === null ? null : lf(body);
      for (const item of this.proposals) {
        if (item.file !== p.file || item.state !== "pending") continue;
        const offset = this.anchors.get(item.id);
        if (
          updated === null ||
          item.original === null ||
          offset === undefined ||
          (offset < end && offset + item.original.length > start)
        ) {
          item.state = "stale";
          continue;
        }
        const position = offset >= end ? offset + delta : offset;
        if (uniqueIndex(updated, item.original) !== position) item.state = "stale";
        else this.anchors.set(item.id, position);
      }
    } finally {
      this.busy = false;
    }
  }
}
