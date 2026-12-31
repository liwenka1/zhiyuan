import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import type { ReviewAction, ReviewPreview, ReviewSession, ShareNotes, Suggestion } from "@shared/collaboration";
import { isValidWorkspaceEntryName } from "@shared/file-name";
import { workspaceFileKind } from "@shared/workspace-files";
import { MAX_WORKSPACE_DEPTH, isIgnoredWorkspaceDirectory } from "@shared/workspace-policy";
import { validateResources, type SharedResources } from "./resources";
import { eligible } from "./project-evidence";
import { Notebook, numberArg, RequestError, requireInput, lf, rawIndex } from "./notebook";

export function validateScope(share: ShareNotes) {
  const { scope, ids, folder, selection, references = [] } = share;
  requireInput(
    share.requestId === undefined || (typeof share.requestId === "string" && /^[a-f0-9]{48}$/.test(share.requestId))
  );
  requireInput(share.readOnly === undefined || typeof share.readOnly === "boolean");
  if (share.goal !== undefined) safeText(share.goal, 3000, true);
  requireInput(share.saveConversation === undefined || typeof share.saveConversation === "boolean");
  validateResources(share);
  // Mixed-source topics have a separate, dependency-aware read permission.
  requireInput(
    Array.isArray(ids) && Array.isArray(references) && ![...ids, ...references].some((f) => /^wiki\//i.test(f))
  );
  if (scope === "materials") {
    requireInput(
      folder === "" &&
        Array.isArray(ids) &&
        !ids.length &&
        Array.isArray(references) &&
        !references.length &&
        !selection &&
        (share.documents?.length ||
          share.historyIds?.length ||
          share.discussionIds?.length ||
          (share.memory && share.readOnly))
    );
    return;
  }
  if (scope === "project") {
    requireInput(folder === "" && !selection && Array.isArray(references) && !references.length);
    requireInput(share.includeNewFiles === undefined || typeof share.includeNewFiles === "boolean");
    requireInput(
      Array.isArray(ids) &&
        (ids.length > 0 || share.includeNewFiles) &&
        ids.length <= 2000 &&
        new Set(ids).size === ids.length &&
        ids.every(eligible)
    );
    return;
  }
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
type History = { ids: number[]; prior: Snapshot | null };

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

// The bridge can only publish new names. Replacing or removing files requires a window decision.
export class NoteReview {
  readonly task = randomBytes(24).toString("hex");
  readonly expires = Date.now() + 60 * 60 * 1000;
  claimed = false;
  tracking?: ReviewSession["tracking"];
  private initial = new Map<string, string>();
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
    private notify: () => void,
    private createFile?: (file: string, content: string, reason: string, origin?: string) => Promise<void>,
    private recordReply?: (text: string, reason: string, origin?: string) => void,
    readonly groupId: string = randomUUID(),
    private readonly projectName?: string,
    private readonly resources?: SharedResources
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
    this.initial.set(file, lf(raw.slice(from, end)));
    this.files.set(file, { raw, from, end });
    this.index.set(file, raw.slice(from, end));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.index.close();
    this.files.clear();
    this.initial.clear();
    this.history.clear();
    this.proposals = [];
    this.anchors.clear();
  }
  memoryTrace() {
    return this.resources?.memory?.trace;
  }
  snapshot(): ReviewSession {
    return {
      ...(this.resources?.memory ? { memory: this.resources.memory.receipt } : {}),
      task: this.task,
      goal: this.share.goal,
      readOnly: this.share.readOnly,
      claimed: this.claimed,
      requestCode: this.share.requestId?.slice(0, 6),
      groupId: this.groupId,
      tracking: this.tracking,
      expires: this.expires,
      scope: this.share.scope,
      folder: this.share.folder,
      count: this.share.ids.length,
      historyCount: this.share.historyIds?.length,
      discussionCount: this.share.discussionIds?.length,
      historyText: this.share.historyText,
      documentCount: this.share.documents?.length,
      liveContext: this.share.liveContext,
      referenceCount: this.share.references?.length ?? 0,
      target: this.share.scope === "selection" || this.share.scope === "note" ? this.share.ids[0] : this.share.folder,
      proposals: this.proposals.map((p) => ({ ...p, canUndo: this.history.get(p.file)?.at(-1)?.ids[0] === p.id }))
    };
  }
  // Explicit allow-list: callers cannot reflect into methods or pass a path to read.
  call(method: unknown, args: Record<string, unknown>, origin?: string): unknown {
    requireInput(!this.closed && Date.now() < this.expires, "Task closed");
    requireInput(!this.busy, "Review in progress, retry later");
    requireInput(args && typeof args === "object" && !Array.isArray(args));
    requireInput(
      !this.share.readOnly || !["edit", "draft", "create"].includes(String(method)),
      "Read-only collaboration"
    );
    if (method === "suggest_memory") {
      requireInput(this.resources?.memory, "No memory grant");
      return this.resources.memory.propose(args, origin);
    }
    if (method === "context" || method === "document" || method === "history" || method === "knowledge") {
      requireInput(this.resources, "Resource not shared");
      return this.resources.read(method, args);
    }
    const offset = numberArg(args.offset, 0, 0);
    if (this.share.scope === "project") {
      if (method === "catalog")
        return {
          ...this.resources?.catalog(),
          scope: "project",
          projectName: this.projectName,
          count: this.share.ids.length,
          includeNewFiles: this.share.includeNewFiles === true,
          items: this.share.ids.slice(offset, offset + 50).map((file) => ({ file })),
          next: offset + 50 < this.share.ids.length ? offset + 50 : null
        };
      requireInput(method === "status" || method === "reply", "Project access does not authorize note operations");
    }
    switch (method) {
      case "catalog":
        return {
          ...this.resources?.catalog(),
          scope: this.share.scope,
          readOnly: !!this.share.readOnly,
          outputFolder: this.share.folder,
          count: this.index.size,
          activeFile: this.share.scope === "note" || this.share.scope === "selection" ? this.share.ids[0] : undefined,
          ...this.index.catalog(offset, this.share.readOnly ? [...this.files.keys()] : this.share.references)
        };
      case "read":
        return this.index.read(args);
      case "search":
        return this.index.search(args.query, offset);
      case "inspect":
        return this.index.inspect(args.ref, offset);
      case "status":
        return {
          expires: this.expires,
          proposals: this.proposals.map(({ id, kind, file, state }) => ({ id, kind, file, state }))
        };
      case "create":
      case "reply":
      case "draft":
      case "edit":
        return this.submit(method, args, origin);
      default:
        throw new RequestError("Unknown tool");
    }
  }
  private submit(kind: Suggestion["kind"], args: Record<string, unknown>, origin?: string) {
    requireInput(this.proposals.length < 100, "Proposal limit reached");
    const reason = args.reason ?? "";
    safeText(reason, 500, true);
    let source: Suggestion["source"];
    if ((kind === "create" || kind === "draft") && args.ref !== undefined) {
      const row = this.index.get(args.ref);
      requireInput(row.version === args.version, "Read the latest version");
      source = { file: row.file, text: row.body };
    }
    const text = args.text === undefined ? source?.text : args.text;
    safeText(text, 200000, kind === "edit");
    const replacement = lf(text);
    let original: string | null = null;
    let anchor = -1;
    let file: string;
    if (kind === "reply") {
      file = "";
    } else if (kind === "draft" || kind === "create") {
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
      if (args.original === undefined) {
        original = row.body;
        anchor = 0;
      } else {
        safeText(args.original, 200000);
        original = lf(args.original);
        anchor = uniqueIndex(row.body, original);
      }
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
    if (original !== null) {
      for (const pending of this.proposals) {
        if (pending.file !== file || pending.state !== "pending" || pending.original === null) continue;
        const at = this.anchors.get(pending.id)!;
        requireInput(
          anchor !== at && (anchor + original.length <= at || at + pending.original.length <= anchor),
          "Overlapping edit"
        );
      }
    }
    requireInput(
      !this.proposals.some((p) => p.state === "pending" && p.file === file && p.origin !== origin),
      "Review the previous turn for this file first"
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
      kind,
      origin,
      source,
      file,
      original,
      replacement,
      reason,
      citations,
      state: kind === "reply" ? "received" : "pending",
      canUndo: false
    };
    const bytes = Buffer.byteLength(JSON.stringify(item));
    requireInput(this.proposalBytes + bytes <= 4 * 1024 * 1024, "Proposal memory limit reached");
    const publish = () => {
      this.proposalBytes += bytes;
      this.proposals.push(item);
      if (original !== null) this.anchors.set(item.id, anchor);
      this.notify();
      return { id: item.id, file, state: item.state };
    };
    if (kind === "reply") {
      if (origin) this.recordReply?.(replacement, reason, origin);
      else this.recordReply?.(replacement, reason);
    }
    if (kind !== "create") return publish();
    requireInput(this.createFile, "Creation unavailable");
    this.busy = true;
    return (origin ? this.createFile(file, replacement, reason, origin) : this.createFile(file, replacement, reason))
      .then(() => {
        requireInput(!this.closed, "Task closed");
        this.files.set(file, { raw: replacement, from: 0, end: replacement.length });
        this.index.set(file, replacement);
        this.history.set(file, [{ ids: [item.id], prior: null }]);
        item.state = "accepted";
        return publish();
      })
      .catch((error) => {
        if (error instanceof RequestError) throw error;
        throw new RequestError("Could not create this note. Check the name and task status.");
      })
      .finally(() => {
        this.busy = false;
      });
  }

  preview(id: number): ReviewPreview {
    const item = this.proposals.find((p) => p.id === id);
    requireInput(item && !this.closed);
    const file = item.file;
    const entries = this.proposals.filter((p) => p.file === file);
    if (item.kind === "reply")
      return { before: null, after: entries.map((p) => p.replacement).join("\n\n"), pending: [], conflict: false };
    const base = this.files.get(file);
    let after = base ? lf(base.raw.slice(base.from, base.end)) : null;
    const before = this.initial.get(file) ?? entries[0].source?.text ?? null;
    const pending = entries.filter((p) => p.state === "pending");
    if (!base && !pending.length) after = item.replacement;
    let end = after?.length ?? 0;
    let conflict = false;
    const pendingIds = pending.map((p) => p.id);
    for (const p of pending.sort((a, b) => (this.anchors.get(b.id) ?? 0) - (this.anchors.get(a.id) ?? 0))) {
      if (p.original === null) {
        after = p.replacement;
        continue;
      }
      const at = this.anchors.get(p.id);
      if (
        after === null ||
        at === undefined ||
        at + p.original.length > end ||
        after.slice(at, at + p.original.length) !== p.original
      ) {
        conflict = true;
        break;
      }
      after = after.slice(0, at) + p.replacement + after.slice(at + p.original.length);
      end = at;
    }
    return { before, after, pending: pendingIds, conflict };
  }

  async decide({ task, id, decision, replacement, batch }: ReviewAction, persist: Persist) {
    requireInput(!this.busy && !this.closed && task === this.task && Date.now() < this.expires, "Task unavailable");
    const item = this.proposals.find((p) => p.id === id);
    requireInput(item && ["accept", "reject", "undo"].includes(decision));
    const file = item.file;
    const stack = this.history.get(file) ?? [];
    const base = this.files.get(file) ?? null;
    const preview = this.preview(id);
    let next: Snapshot | null;
    let affected: number[];
    if (decision === "undo") {
      const change = stack.at(-1);
      requireInput(change && change.ids[0] === id && !preview.pending.length && base && replacement === undefined);
      next = change.prior;
      affected = change.ids;
    } else {
      // A user decision applies only to the exact set of changes they saw.
      affected = preview.pending;
      requireInput(
        Array.isArray(batch) &&
          id === batch[0] &&
          batch.length === affected.length &&
          batch.every((value, i) => value === affected[i]),
        "Suggestions changed"
      );
      if (decision === "reject") {
        for (const p of this.proposals) if (affected.includes(p.id)) p.state = "rejected";
        return;
      }
      requireInput(!preview.conflict, "Conflicting suggestions");
      const proposed = replacement === undefined ? preview.after : replacement;
      safeText(proposed, base ? 2 * 1024 * 1024 : 200000, !!base);
      requireInput(lf(proposed) === proposed);
      if (base) {
        const inserted = base.raw.includes("\r\n") ? proposed.replace(/\n/g, "\r\n") : proposed;
        const raw = base.raw.slice(0, base.from) + inserted + base.raw.slice(base.end);
        requireInput(raw !== base.raw && raw.length <= 2 * 1024 * 1024, "Invalid change");
        next = { raw, from: base.from, end: base.from + inserted.length };
      } else {
        requireInput(item.kind === "draft");
        next = { raw: proposed, from: 0, end: proposed.length };
      }
    }
    this.busy = true;
    try {
      await persist(file, base?.raw ?? null, next?.raw ?? null);
      if (this.closed) return;
      if (decision === "undo") stack.pop();
      else stack.push({ ids: affected, prior: base });
      this.history.set(file, stack);
      for (const p of this.proposals)
        if (affected.includes(p.id)) p.state = decision === "undo" ? "undone" : "accepted";
      if (next) this.files.set(file, next);
      else this.files.delete(file);
      this.index.set(file, next ? next.raw.slice(next.from, next.end) : null);
    } finally {
      this.busy = false;
    }
  }
}
