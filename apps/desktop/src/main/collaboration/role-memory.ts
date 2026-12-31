import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync, rmSync } from "node:fs";
import {
  latest,
  memoryRef,
  topicKey,
  maxSharedMemories,
  type MemoryAction,
  type MemoryEntry,
  type MemorySuggestion,
  type ProjectRole,
  type MemorySource,
  type MemoryRef,
  type RoleBook,
  type MemoryText,
  type MemoryVersion,
  type MemoryShare,
  type MemoryTrace,
  type MemoryReceipt
} from "@shared/role-memory";
import { redact, validId } from "./codex-client";
import { inspectTarget } from "../git/restore";
import { KnowledgeLibraries } from "./knowledge-libraries";
import { eligible } from "./project-evidence";
import { readRegular, mirror } from "./safe-metadata";
import { requireInput } from "./notebook";

type StoredRole = Omit<ProjectRole, "stamp"> & { revision: number };
type StoredEntry = Omit<MemoryEntry, "stamp" | "portable" | "stale" | "conflict">;
type StoredDraft = Omit<MemorySuggestion, "stamp">;
type RecordData = StoredRole | StoredEntry | StoredDraft;
type Area = "roles" | "memory" | "private" | "suggestions";
const hash = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
const maxSize = 2 * 1024 * 1024;
const digest = (data: unknown) => hash(JSON.stringify(data));
// A second citation on the same revision must not invalidate every dependent lesson.
// A grant, in contrast, always pins the exact record the user reviewed.
function ruleRef(entry: MemoryEntry): MemoryRef {
  const { title, text, active } = latest(entry);
  return { id: entry.id, stamp: digest([entry.id, entry.versions.length, title, text, active]) };
}
const validHash = (s: unknown) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const validRef = (v: MemoryRef) => v && validId(v.id) && validHash(v.stamp);
const short = (s: unknown, max: number): s is string =>
  typeof s === "string" && !!s.trim() && s.length <= max && !/[\0\uD800-\uDFFF]/u.test(s);
function checkText(v: MemoryText) {
  requireInput(short(v.title, 100) && !/\p{Cc}/u.test(v.title) && short(v.text, 2000));
}
function checkSource(v: MemorySource) {
  requireInput(v && ["manual", "agent", "archive", "task", "wiki"].includes(v.kind));
  requireInput(v.group === undefined || validId(v.group));
  requireInput(v.revision === undefined || Number.isSafeInteger(v.revision));
  requireInput(v.file === undefined || (eligible(v.file) && !v.file.split("/").some((p) => p.startsWith("."))));
  requireInput(v.digest === undefined || (v.file && (v.digest === "removed" || validHash(v.digest))));
  if (v.kind === "wiki")
    requireInput((v.library === "main" || validId(v.library)) && v.file?.startsWith("Wiki/") && validHash(v.digest));
  requireInput(v.quote === undefined || short(v.quote, 400));
}
function validate(area: Area, id: string, v: RecordData) {
  requireInput(v && validId(id) && v.id === id);
  if (area === "roles") {
    requireInput(
      "brief" in v &&
        short(v.name, 60) &&
        !/\p{Cc}/u.test(v.name) &&
        short(v.brief, 2000) &&
        typeof v.active === "boolean" &&
        Number.isSafeInteger(v.revision)
    );
    return;
  }
  requireInput("role" in v && (v.role === null || validId(v.role)));
  if (area === "suggestions") {
    requireInput("source" in v && Number.isSafeInteger(v.created) && (!v.target || validRef(v.target)));
    requireInput(v.counterEvidence === undefined || (v.target && short(v.counterEvidence, 400)));
    checkText(v);
    checkSource(v.source);
    return;
  }
  requireInput("versions" in v && Array.isArray(v.versions) && v.versions.length > 0);
  for (const item of v.versions) {
    checkText(item);
    requireInput(
      typeof item.active === "boolean" &&
        Number.isSafeInteger(item.created) &&
        Array.isArray(item.sources) &&
        item.sources.length <= 32
    );
    item.sources.forEach(checkSource);
    requireInput(!item.dependency || (v.role && validRef(item.dependency)));
  }
}
function match<T extends MemoryRef>(rows: T[], ref: MemoryRef): T {
  requireInput(validRef(ref));
  const row = rows.find((x) => x.id === ref.id);
  requireInput(row && row.stamp === ref.stamp, "Memory changed");
  return row;
}
export function checkMemoryShare(share: MemoryShare) {
  requireInput(share && typeof share.suggestions === "boolean" && (!share.role || validRef(share.role)));
  requireInput(
    Array.isArray(share.entries) &&
      share.entries.length <= maxSharedMemories &&
      share.entries.every(validRef) &&
      new Set(share.entries.map((x) => x.id)).size === share.entries.length
  );
  requireInput(share.entries.length || share.role || share.suggestions);
}
// Cache only content digests. File identity includes the root, inode, size,
// mtime and ctime, and all path components are rechecked on every lookup.
const sourceHashes = new Map<string, string>();
export function sourceVersion(root: string, file: string) {
  const target = inspectTarget(root, file);
  if (!target.exists) return "removed";
  const existing = sourceHashes.get(target.identity);
  if (existing) return existing;
  const digest = hash(readRegular(target.target, 32 * 1024 * 1024));
  requireInput(inspectTarget(root, file).identity === target.identity, "Source changed");
  if (sourceHashes.size >= 512) sourceHashes.clear();
  sourceHashes.set(target.identity, digest);
  return digest;
}

// One record per file. All read/compare/replace sequences are synchronous in the single
// desktop main process. Only explicitly portable content goes into the workspace.
export class RoleMemory {
  private readonly key: string;
  constructor(
    readonly root: string,
    private userData: string
  ) {
    this.key = this.identity();
  }
  private identity() {
    const s = lstatSync(this.root, { bigint: true });
    requireInput(s.isDirectory());
    return digest([this.root, String(s.dev), String(s.ino), String(s.birthtimeNs)]);
  }
  private directory(area: Area, create = false) {
    requireInput(this.identity() === this.key, "Workspace changed");
    const portable = area === "roles" || area === "memory";
    let dir = portable ? this.root : this.userData;
    for (const component of portable ? [".zhiyuan", area] : ["role-data", this.key, area]) {
      dir = path.join(dir, component);
      if (!lstatSync(dir, { throwIfNoEntry: false })) {
        if (!create) return;
        mkdirSync(dir, { mode: 0o700 });
      }
      requireInput(lstatSync(dir).isDirectory(), "Unsafe memory directory");
    }
    return dir;
  }
  private write(area: Area, value: RecordData, base?: MemoryRef) {
    validate(area, value.id, value);
    const dir = this.directory(area, true)!;
    const file = path.join(dir, value.id + ".json");
    const body = JSON.stringify(value);
    requireInput(Buffer.byteLength(body) <= maxSize, "Memory record too large");
    const tmp = path.join(dir, "." + randomUUID());
    writeFileSync(tmp, body, { flag: "wx", mode: 0o600 });
    try {
      if (base) requireInput(value.id === base.id && hash(readRegular(file, maxSize)) === base.stamp, "Memory changed");
      else requireInput(!lstatSync(file, { throwIfNoEntry: false }));
      renameSync(tmp, file);
      if (area !== "suggestions") mirror(file, body);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  private remove(area: Area, ref: MemoryRef) {
    requireInput(validRef(ref));
    const file = path.join(this.directory(area)!, ref.id + ".json");
    requireInput(hash(readRegular(file, maxSize)) === ref.stamp, "Memory changed");
    rmSync(file + ".bak", { force: true });
    unlinkSync(file);
  }
  list(selection?: MemoryRef[]): RoleBook {
    const book: RoleBook = { roles: [], suggestions: [], entries: [], damaged: 0 };
    const locations = new Map<string, { area: Area; file: string } | null>();
    const files = new Map<string, string>();
    const matches = (file: string, expected: string) => {
      if (!files.has(file)) files.set(file, sourceVersion(this.root, file));
      return files.get(file) === expected;
    };
    let libraries: KnowledgeLibraries | undefined;
    for (const area of ["roles", "memory", "private", "suggestions"] as const) {
      const dir = this.directory(area);
      if (!dir) continue;
      const names = readdirSync(dir).filter((x) => x.endsWith(".json"));
      requireInput(names.length <= 4096, "Too many memory files");
      for (const name of names) {
        const id = name.slice(0, -5);
        // Never let a portable file shadow a private record, even when one is damaged.
        locations.set(id, locations.has(id) ? null : { area, file: path.join(dir, name) });
      }
    }
    const wanted = new Set(selection?.map((r) => r.id) ?? locations.keys());
    // Conflict notices are local. Check them on every read, including previously issued grants.
    if (selection?.length) {
      for (const [id, item] of locations) if (item?.area === "suggestions") wanted.add(id);
    }
    for (const id of wanted) {
      const item = locations.get(id);
      try {
        requireInput(item && validId(id));
        const raw = readRegular(item.file, maxSize);
        const data = JSON.parse(raw.toString("utf8"));
        validate(item.area, id, data);
        const stamp = hash(raw);
        if (item.area === "roles") book.roles.push({ ...data, stamp });
        else if (item.area === "suggestions") book.suggestions.push({ ...data, stamp });
        else {
          const entry: MemoryEntry = { ...data, stamp, portable: item.area === "memory", stale: false };
          book.entries.push(entry);
          // Resolve the direct dependency locally. It never joins the grant implicitly.
          const dep = latest(entry).dependency;
          if (selection && dep && selection.some((r) => r.id === id)) wanted.add(dep.id);
        }
      } catch {
        book.damaged++;
      }
    }
    for (const entry of book.entries) {
      entry.conflict = book.suggestions.some(
        (d) => d.counterEvidence && d.target?.id === entry.id && d.target.stamp === entry.stamp && d.role === entry.role
      );
      entry.stale =
        entry.conflict ||
        latest(entry).sources.some((source) => {
          if (!source.digest || !source.file) return false;
          try {
            if (!matches(source.file, source.digest)) return true;
            if (source.kind !== "wiki") return false;
            libraries ??= new KnowledgeLibraries(this.root, this.userData);
            return libraries
              .get(source.library!)
              .memoryDependencies(source.file, source.digest)
              .some((x) => !matches(x.file, x.version));
          } catch {
            return true;
          }
        });
    }
    for (const entry of book.entries) {
      const dep = latest(entry).dependency;
      if (
        dep &&
        !book.entries.some(
          (x) => x.role === null && x.id === dep.id && ruleRef(x).stamp === dep.stamp && !x.stale && latest(x).active
        )
      )
        entry.stale = true;
    }
    book.entries.sort((a, b) => latest(b).created - latest(a).created);
    book.suggestions.sort((a, b) => b.created - a.created);
    book.roles.sort((a, b) => a.name.localeCompare(b.name));
    return book;
  }
  role(ref: MemoryRef) {
    const role = match(this.list([ref]).roles, ref);
    requireInput(role.active);
    return role;
  }
  suggest(v: MemoryText, role: string | null, source: MemorySource, target?: MemoryRef, counterEvidence?: string) {
    checkText(v);
    const book = this.list();
    requireInput(book.suggestions.length < 256 && (role === null || book.roles.some((x) => x.id === role && x.active)));
    const current = target && match(book.entries, target);
    if (current) requireInput(current.role === role);
    const title = redact(v.title.trim()),
      text = redact(v.text.trim());
    if (counterEvidence !== undefined)
      requireInput(current && short(counterEvidence, 400) && text !== latest(current).text);
    const evidence = counterEvidence && redact(counterEvidence.trim());
    if (
      book.suggestions.some(
        (x) =>
          x.role === role &&
          x.title === title &&
          x.text === text &&
          x.target?.stamp === target?.stamp &&
          x.counterEvidence === evidence &&
          digest(x.source) === digest(source)
      )
    )
      return;
    this.write("suggestions", {
      id: randomUUID(),
      title,
      text,
      source,
      created: Date.now(),
      role,
      target,
      counterEvidence: evidence
    });
  }
  change(a: Exclude<MemoryAction, { type: "extract" | "cancel" }>): RoleBook {
    const book = this.list();
    if (a.type === "list") return book;
    if (a.type === "role") {
      const current = a.base && match(book.roles, a.base);
      const role = {
        id: current?.id ?? randomUUID(),
        name: a.name.trim(),
        brief: a.brief.trim(),
        active: a.active,
        revision: (current?.revision ?? 0) + 1
      };
      requireInput(
        !book.roles.some((r) => r.id !== role.id && topicKey(r.name) === topicKey(role.name)),
        "Duplicate role"
      );
      this.write("roles", role, current);
    } else if (a.type === "dismiss") {
      this.remove("suggestions", match(book.suggestions, a.draft));
    } else if (a.type === "save") {
      checkText(a);
      const current = a.base && match(book.entries, a.base);
      const draft = a.draft && match(book.suggestions, a.draft);
      requireInput(a.role === null || book.roles.some((x) => x.id === a.role && x.active));
      requireInput(
        typeof a.portable === "boolean" && (!current || (current.role === a.role && current.portable === a.portable))
      );
      requireInput(
        !book.entries.some(
          (e) => e.id !== current?.id && e.role === a.role && topicKey(latest(e).title) === topicKey(a.title)
        ),
        "Duplicate topic"
      );
      if (draft?.target && current && draft.target.id === current.id && draft.target.stamp !== current.stamp)
        requireInput(a.compared === current.stamp, "Compare the newer revision first");
      let dependency: MemoryRef | undefined;
      if (a.dependency) {
        const common = match(book.entries, a.dependency);
        dependency = ruleRef(common);
        requireInput(
          a.role && common.role === null && latest(common).active && !common.stale && (!a.portable || common.portable)
        );
      }
      const source = draft?.counterEvidence
        ? { ...draft.source, quote: draft.counterEvidence }
        : (draft?.source ?? a.source ?? { kind: "manual" });
      checkSource(source);
      // Source quotes and chat pointers stay in the private area, even on explicit export.
      const evidence: MemorySource = a.portable
        ? {
            kind: source.kind,
            ...(source.kind === "task" ? { revision: source.revision, group: source.group } : {}),
            file: source.file,
            library: source.library,
            digest: source.digest
          }
        : source;
      const prior = current && latest(current);
      const same =
        prior &&
        prior.active &&
        !current?.stale &&
        prior.title === a.title.trim() &&
        prior.text === a.text.trim() &&
        prior.dependency?.stamp === dependency?.stamp;
      const sources = same ? [...prior.sources] : [];
      if (!sources.some((x) => digest(x) === digest(evidence))) sources.push(evidence);
      if (!same || sources.length !== prior.sources.length) {
        const next: MemoryVersion = {
          title: a.title.trim(),
          text: a.text.trim(),
          active: true,
          created: Date.now(),
          sources: sources.slice(-32),
          dependency
        };
        this.write(
          a.portable ? "memory" : "private",
          {
            id: current?.id ?? randomUUID(),
            role: a.role,
            versions: [...(current?.versions.slice(0, same ? -1 : undefined) ?? []), next]
          },
          current
        );
      }
      if (draft) this.remove("suggestions", draft);
    } else {
      const entry = match(book.entries, a.base);
      const area = entry.portable ? "memory" : "private";
      if (a.type === "forget") this.remove(area, entry);
      else {
        requireInput(a.type === "toggle" || a.type === "restore");
        const previous = a.type === "toggle" ? latest(entry) : entry.versions[a.index];
        requireInput(previous);
        if (a.type === "restore") {
          requireInput(Number.isSafeInteger(a.index) && a.index >= 0 && a.index < entry.versions.length - 1);
          requireInput(
            !book.entries.some(
              (x) =>
                x.id !== entry.id && x.role === entry.role && topicKey(latest(x).title) === topicKey(previous.title)
            ),
            "Another entry already uses this topic"
          );
        }
        const next = { ...previous, active: a.type === "toggle" ? a.active : true, created: Date.now() };
        this.write(area, { id: entry.id, role: entry.role, versions: [...entry.versions, next] }, entry);
      }
    }
    return this.list();
  }
  resolve(share: MemoryShare) {
    checkMemoryShare(share);
    const book = this.list(share.role ? [share.role, ...share.entries] : share.entries);
    const role = share.role && match(book.roles, share.role);
    requireInput(!role || role.active);
    const entries = share.entries.map((ref) => {
      const entry = match(book.entries, ref);
      requireInput(
        !entry.stale && latest(entry).active && (entry.role === null || role?.id === entry.role),
        "Memory unavailable"
      );
      return entry;
    });
    return { role, entries };
  }
}

// The MCP side has no list-all, lookup-by-id, approval, or mutation capability.
// References such as m1 have meaning only inside this grant.
export class GrantedMemory {
  readonly receipt: MemoryReceipt;
  readonly trace: MemoryTrace;
  private submitted = 0;
  constructor(
    private store: RoleMemory,
    private grant: MemoryShare,
    private changed: () => void
  ) {
    const { role, entries } = store.resolve(grant);
    this.trace = { role: role?.id, entries: entries.map((e) => ({ id: e.id, version: e.versions.length })) };
    this.receipt = {
      role: role?.name,
      titles: entries.map((e) => latest(e).title + " · v" + e.versions.length),
      suggestions: grant.suggestions,
      delivered: false
    };
  }
  catalog() {
    const { role, entries } = this.store.resolve(this.grant);
    if (!this.receipt.delivered) {
      this.receipt.delivered = true;
      this.changed();
    }
    return {
      role: role ? { name: role.name, brief: role.brief } : undefined,
      entries: entries.map((entry, i) => ({
        ref: "m" + (i + 1),
        scope: entry.role ? "role" : "project",
        version: entry.versions.length,
        title: latest(entry).title,
        text: latest(entry).text
      })),
      suggestions: this.grant.suggestions
    };
  }
  propose(args: Record<string, unknown>, group?: string) {
    requireInput(this.grant.suggestions && this.receipt.delivered && this.submitted < 12, "Suggestions not authorized");
    const { entries, role } = this.store.resolve(this.grant);
    requireInput(args.scope === "project" || (args.scope === "role" && role));
    const owner = args.scope === "project" ? null : role!.id;
    const target = args.ref === undefined ? undefined : entries.find((_, i) => "m" + (i + 1) === args.ref);
    requireInput(args.ref === undefined || target?.role === owner);
    requireInput(short(args.title, 100) && short(args.text, 2000));
    requireInput(args.counterEvidence === undefined || (target && short(args.counterEvidence, 400)));
    this.store.suggest(
      { title: args.title, text: args.text },
      owner,
      { kind: "agent", group },
      target && memoryRef(target),
      args.counterEvidence
    );
    this.submitted++;
    this.changed();
    return { state: "awaiting_user_review" };
  }
}
