import { BrokenMetadata, mirror } from "./safe-metadata";
import type { MetadataTarget } from "@shared/workspace-care";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { normalizeFileNameSegment, isValidWorkspaceEntryName, isValidWorkspaceFolderName } from "@shared/file-name";
import {
  knowledgeSource,
  type KnowledgeDraft,
  type KnowledgeJob,
  type KnowledgeMatches,
  type KnowledgeQuery,
  type KnowledgeState,
  type SourceInfo,
  type Passage,
  type Topic,
  type TopicInfo
} from "@shared/knowledge";
import { MAX_WORKSPACE_DEPTH } from "@shared/workspace-policy";
import { workspaceFileKind } from "@shared/workspace-files";
import { inspectTarget } from "../git/restore";
import { requireInput } from "./notebook";
import type { InputDocument, runKnowledgeAgent } from "./knowledge-agent";
import type { Activity, Entry } from "./history";

function escape(v: string) {
  return v.replace(/[\\<>[\]\x60*_]/g, "\\$&");
}
function refLink(file: string) {
  const url = file
    .split("/")
    .map((p) => encodeURIComponent(p).replace(/\(/g, "%28").replace(/\)/g, "%29"))
    .join("/");
  return "[" + escape(file) + "](../" + url + ")";
}
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const validSource = (file: string) => {
  if (typeof file !== "string" || !knowledgeSource(file)) return false;
  const parts = file.split("/");
  return (
    isValidWorkspaceEntryName(parts.pop()!) &&
    parts.length <= MAX_WORKSPACE_DEPTH &&
    parts.every(isValidWorkspaceFolderName)
  );
};
const validTopic = (file: string) =>
  typeof file === "string" &&
  file.startsWith("Wiki/") &&
  file.endsWith(".md") &&
  isValidWorkspaceEntryName(file.slice(5));
const validText = (v: unknown) => typeof v === "string";
function checkTopic(topic: Topic) {
  requireInput(validTopic(topic.file) && validText(topic.version) && Number.isSafeInteger(topic.updated));
  requireInput(Array.isArray(topic.aliases) && topic.aliases.every(validText));
  requireInput(
    Array.isArray(topic.sources) &&
      topic.sources.length &&
      topic.sources.every((s) => validSource(s.file) && validText(s.version) && validText(s.summary))
  );
  requireInput(
    Array.isArray(topic.citations) &&
      topic.citations.every(
        (c) => topic.sources.some((s) => s.file === c.file) && validText(c.loc) && validText(c.text)
      )
  );
}
const maxMetadata = 16 * 1024 * 1024;
export class JsonFile<T> {
  constructor(
    private root: string,
    private folders: string[],
    private empty: () => T,
    private check: (data: T) => void
  ) {}
  private path(create: boolean) {
    let dir = this.root;
    for (const part of this.folders) {
      dir = path.join(dir, part);
      if (!lstatSync(dir, { throwIfNoEntry: false })) {
        if (!create) return;
        mkdirSync(dir, { mode: 0o700 });
      }
      requireInput(lstatSync(dir).isDirectory(), "Unsafe knowledge directory");
    }
    const file = path.join(dir, "index.json");
    const stat = lstatSync(file, { throwIfNoEntry: false });
    requireInput(!stat || (stat.isFile() && stat.nlink === 1 && stat.size <= maxMetadata));
    return create || stat ? file : undefined;
  }
  problem(target: MetadataTarget) {
    try {
      this.read();
      return undefined;
    } catch {
      const file = this.path(false);
      requireInput(file);
      return new BrokenMetadata(file, target, maxMetadata, (b) => this.check(JSON.parse(b.toString("utf8"))));
    }
  }
  read(): T {
    const name = this.path(false);
    if (!name) return this.empty();
    const data = JSON.parse(readFileSync(name, "utf8"));
    this.check(data);
    return data;
  }
  write(value: T) {
    this.check(value);
    const data = JSON.stringify(value);
    requireInput(Buffer.byteLength(data) <= maxMetadata, "Storage full");
    const file = this.path(true)!;
    if (lstatSync(file, { throwIfNoEntry: false })) this.read();
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });
    try {
      renameSync(tmp, file);
      if (!this.folders.includes("versions")) mirror(file, data);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}
// The membership id changes on removal and re-addition, even for identical bytes.
// A later opt-in must not silently re-enable an old agent's grant.
type Catalog = { files: Record<string, string>; topics: Topic[] };
export type ReadMaterial = (file: string) => Promise<unknown>;
type Cached = { identity: string; doc?: InputDocument; issue?: "large" | "unreadable" | "missing" };
type Save = (task: Activity, entry: Entry, valid: () => boolean) => Promise<void>;
const cost = (d: InputDocument) => d.lines.reduce((n, p) => n + p.text.length + p.loc.length + 48, 0);
export const maxBatch = 16;
function split(lines: Passage[]) {
  const result: Passage[] = [];
  for (const { loc, text } of lines) {
    requireInput(typeof loc === "string" && typeof text === "string");
    for (let from = 0; from < text.length; from += 4000) {
      const part = text.slice(from, from + 4000);
      if (part.trim()) result.push({ loc: from ? loc + " · " + (from / 4000 + 1) : loc, text: part });
    }
  }
  return result;
}

export class SourceCache {
  docs = new Map<string, Cached>();
  extracting = new Map<string, Promise<Cached>>();
  size = 0;
}
export class KnowledgeStore {
  private catalog: JsonFile<Catalog>;
  private pending: JsonFile<KnowledgeDraft[]>;
  private evict(file: string) {
    const old = this.cache.docs.get(file);
    if (old?.doc) this.cache.size -= cost(old.doc);
    this.cache.docs.delete(file);
  }
  // Keep the source links paired with the exact Markdown version across history restores.
  private snapshot(file: string, version: string) {
    return new JsonFile<Topic | null>(
      this.root,
      [".zhiyuan", "knowledge", "versions", hash(file + "\0" + version)],
      () => null,
      (value) => {
        requireInput(value && value.file === file && value.version === version);
        checkTopic(value);
      }
    );
  }
  private effective(topic: Topic, content: string | null) {
    if (content === null) return topic;
    const version = hash(content);
    if (version === topic.version) return topic;
    return this.snapshot(topic.file, version).read() ?? topic;
  }
  constructor(
    readonly root: string,
    privateDir: string,
    id = "main",
    private cache = new SourceCache()
  ) {
    requireInput(id === "main" || /^[a-f0-9-]{36}$/.test(id));
    const space = id === "main" ? [] : ["libraries", id];
    this.catalog = new JsonFile<Catalog>(
      root,
      [".zhiyuan", "knowledge", ...space],
      () => ({ files: {}, topics: [] }),
      (data) => {
        requireInput(
          data.files &&
            typeof data.files === "object" &&
            !Array.isArray(data.files) &&
            Object.keys(data.files).length <= 500 &&
            Object.entries(data.files).every(([file, id]) => validSource(file) && validText(id) && id.length > 0)
        );
        requireInput(Array.isArray(data.topics) && new Set(data.topics.map((t) => t.file)).size === data.topics.length);
        data.topics.forEach(checkTopic);
      }
    );
    // Pending responses and the user's question do not travel with a copied repository.
    this.pending = new JsonFile<KnowledgeDraft[]>(
      privateDir,
      ["wiki-drafts", hash(root), ...space],
      () => [],
      (items) => {
        requireInput(Array.isArray(items));
        for (const d of items) {
          checkTopic(d);
          requireInput(
            validText(d.id) &&
              validText(d.purpose) &&
              validText(d.after) &&
              hash(d.after) === d.version &&
              (d.before === null || validText(d.before))
          );
        }
      }
    );
  }
  problem(id: string) {
    return this.catalog.problem({ kind: "library", id }) ?? this.pending.problem({ kind: "drafts", id });
  }
  // A reviewed memory may depend on a topic without granting the agent
  // access to its text, bibliography, library name or source paths.
  memoryDependencies(file: string, version: string) {
    const catalog = this.catalog.read();
    const current = catalog.topics.find((t) => t.file === file);
    requireInput(current && /^[0-9a-f]{64}$/.test(version));
    const topic = current.version === version ? current : this.snapshot(file, version).read();
    requireInput(topic && topic.sources.every((s) => !!catalog.files[s.file]));
    return topic.sources.map(({ file, version }) => ({ file, version }));
  }
  describe() {
    const { files, topics } = this.catalog.read();
    const drafts = this.pending.read();
    return {
      files: Object.keys(files),
      topics: topics.map((t) => ({ file: t.file, sources: t.sources.map((s) => s.file) })),
      drafts: drafts.length,
      reserved: drafts.map((d) => d.file)
    };
  }
  clear() {
    this.pending.write([]);
    this.catalog.write({ files: {}, topics: [] });
  }
  select(files: string[], add: boolean) {
    requireInput(Array.isArray(files) && files.length > 0 && files.every(validSource));
    const data = this.catalog.read();
    if (add) for (const f of files) requireInput(inspectTarget(this.root, f).exists);
    for (const f of files) {
      if (add) data.files[f] ??= randomUUID();
      else delete data.files[f];
    }
    this.catalog.write(data);
  }
  forget(file: string) {
    const data = this.catalog.read();
    data.topics = data.topics.filter((t) => t.file !== file);
    this.catalog.write(data);
  }
  reject(id: string) {
    this.pending.write(this.pending.read().filter((d) => d.id !== id));
  }
  private async load(file: string, material: ReadMaterial): Promise<Cached> {
    try {
      const { identity, target, exists } = inspectTarget(this.root, file);
      if (!exists) return { identity, issue: "missing" };
      const cached = this.cache.docs.get(file);
      if (cached?.identity === identity && cached.doc) return cached;
      const key = file + "\0" + identity;
      const pending = this.cache.extracting.get(key);
      if (pending) return pending;
      const load = this.extract(file, material, target, identity);
      this.cache.extracting.set(key, load);
      try {
        return await load;
      } finally {
        this.cache.extracting.delete(key);
      }
    } catch {
      return { identity: "", issue: "unreadable" };
    }
  }
  private async extract(file: string, material: ReadMaterial, target: string, identity: string): Promise<Cached> {
    try {
      const markdown = workspaceFileKind(file) === "markdown";
      if (lstatSync(target).size > (markdown ? 4 : 32) * 1024 * 1024) return { identity, issue: "large" };
      const bytes = await readFile(target);
      const lines = markdown
        ? new TextDecoder("utf8", { fatal: true })
            .decode(bytes)
            .split(/\r\n?|\n/, 20001)
            .map((text, i) => ({ loc: "L" + (i + 1), text }))
        : await material(file);
      requireInput(Array.isArray(lines) && inspectTarget(this.root, file).identity === identity);
      if (lines.length > 20000 || lines.reduce((sum: number, p: Passage) => sum + p.text.length, 0) > 1_000_000)
        return { identity, issue: "large" };
      const passages = split(lines);
      requireInput(passages.length);
      const doc = { file, version: hash(bytes), lines: passages };
      this.evict(file);
      this.cache.size += cost(doc);
      this.cache.docs.set(file, { identity, doc });
      while (this.cache.size > 16_000_000 && this.cache.docs.size) this.evict(this.cache.docs.keys().next().value!);
      return { identity, doc };
    } catch {
      return { identity: "", issue: "unreadable" };
    }
  }
  private async topicText(file: string) {
    requireInput(validTopic(file));
    const { target, exists, identity } = inspectTarget(this.root, file);
    if (!exists) return null;
    requireInput(lstatSync(target).size <= 1024 * 1024);
    const text = await readFile(target, "utf8");
    requireInput(inspectTarget(this.root, file).identity === identity);
    return text;
  }
  private async topicIndex(data: Catalog) {
    const topics: TopicInfo[] = [];
    for (const current of data.topics) {
      const content = await this.topicText(current.file).catch(() => null);
      const t = this.effective(current, content);
      topics.push({
        ...t,
        content,
        state: content === null ? "missing" : hash(content) !== t.version ? "edited" : "current"
      });
    }
    const links = new Map<string, Topic["sources"]>();
    for (const topic of topics)
      for (const src of topic.sources) {
        const list = links.get(src.file) ?? [];
        list.push(src);
        links.set(src.file, list);
      }
    return { topics, links };
  }
  async view(read: ReadMaterial): Promise<KnowledgeState> {
    const data = this.catalog.read();
    const { topics, links } = await this.topicIndex(data);
    const sources: SourceInfo[] = [];
    const fingerprints = new Map<string, string>();
    for (const file of Object.keys(data.files)) {
      const { issue, doc } = await this.load(file, read);
      const linked = links.get(file) ?? [];
      const known = linked.find((s) => s.version === doc?.version);
      sources.push({
        file,
        version: doc?.version ?? "",
        passages: doc?.lines.length ?? 0,
        sameAs: doc && fingerprints.get(doc.version),
        state: issue ?? (known ? "current" : linked.length ? "changed" : "new"),
        summary: known?.summary
      });
      if (doc && !fingerprints.has(doc.version)) fingerprints.set(doc.version, file);
    }
    const stale = (t: Topic) =>
      t.sources.some((s) => !sources.some((d) => d.file === s.file && d.version === s.version && d.version));
    for (const t of topics) if (t.content !== null && stale(t)) t.state = "stale";
    const drafts: KnowledgeState["drafts"] = [];
    for (const d of this.pending.read()) {
      const target = await this.topicText(d.file).catch(() => undefined);
      drafts.push({ ...d, conflict: target !== d.before || stale(d) });
    }
    return { sources, topics, drafts };
  }
  async search(
    req: KnowledgeQuery,
    read: ReadMaterial,
    seen = new Map<string, { version: string; matchedHeader: boolean }>()
  ): Promise<KnowledgeMatches> {
    const { query, file, offset = 0 } = req;
    requireInput(typeof query === "string" && query.length <= 500 && Number.isSafeInteger(offset) && offset >= 0);
    const data = this.catalog.read();
    const sourceOnly = file && validSource(file);
    const { topics, links } = sourceOnly
      ? { topics: [], links: new Map<string, Topic["sources"]>() }
      : await this.topicIndex(data);
    const terms = query.trim().toLowerCase().split(/\s+/);
    const hits: KnowledgeMatches["hits"] = [];
    let total = 0;
    let start = offset;
    function match(name: string, kind: "topic" | "source", loc: string, text: string) {
      if (!text.trim()) return;
      const haystack = text.toLowerCase();
      if (!terms.every((t) => haystack.includes(t))) return;
      if (total++ < start || hits.length >= 50) return;
      const from = file ? 0 : Math.max(0, haystack.indexOf(terms[0]) - 50);
      hits.push({ file: name, kind, loc, text: (from ? "…" : "") + text.slice(from, from + (file ? 4000 : 240)) });
    }
    for (const t of topics) {
      if (!t.content || (file && file !== t.file)) continue;
      match(t.file, "topic", "", [t.file, ...t.aliases].join(" · "));
      t.content.split("\n").forEach((line, i) => match(t.file, "topic", "L" + (i + 1), line));
    }
    for (const name of Object.keys(data.files)) {
      if (file && file !== name) continue;
      // Raw passages and paths are shared, while each library can hold a
      // different reviewed summary. Do not skip a hit from a later summary.
      const previous = seen.get(name);
      const doc = previous ? undefined : (await this.load(name, read)).doc;
      if (!previous && !doc) continue;
      const entry = previous ?? { version: doc!.version, matchedHeader: false };
      if (!file && !entry.matchedHeader) {
        const summary = links.get(name)?.find((s) => s.version === entry.version)?.summary;
        const count = total;
        match(name, "source", "", name + (summary ? " · " + summary : ""));
        entry.matchedHeader = total > count;
      }
      seen.set(name, entry);
      if (!doc) continue;
      const lines = doc.lines;
      if (file && req.loc && !query)
        start =
          Math.floor(
            Math.max(
              0,
              lines.findIndex((p) => p.loc === req.loc)
            ) / 50
          ) * 50;
      for (const p of lines) match(name, "source", p.loc, p.text);
    }
    return { hits, total, start };
  }
  // Snapshot only approved, published topics that are entirely covered by this grant.
  // A later change can shrink the grant, never expand it.
  async grant(allowed: Set<string>, versions = new Map<string, { version: string; identity: string }>()) {
    const catalog = this.catalog.read();
    const entries: {
      file: string;
      content: string;
      ref: string;
      identity: string;
      dependencies: string[];
      catalogVersion: string;
      aliases: string[];
    }[] = [];
    for (const current of catalog.topics) {
      try {
        const { identity } = inspectTarget(this.root, current.file);
        const text = await this.topicText(current.file);
        if (text === null) continue;
        const t = this.effective(current, text);
        if (hash(text) !== t.version || !t.sources.every((s) => allowed.has(s.file) && !!catalog.files[s.file]))
          continue;
        let ok = true;
        for (const s of t.sources) {
          if (!versions.has(s.file)) {
            const { target, identity, exists } = inspectTarget(this.root, s.file);
            if (!exists || lstatSync(target).size > 32 * 1024 * 1024) {
              ok = false;
              break;
            }
            const version = hash(await readFile(target));
            if (inspectTarget(this.root, s.file).identity !== identity) {
              ok = false;
              break;
            }
            versions.set(s.file, { version, identity });
          }
          if (versions.get(s.file)?.version !== s.version) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        entries.push({
          catalogVersion: current.version,
          aliases: t.aliases,
          file: t.file,
          content: text,
          ref: "k-" + randomUUID(),
          identity,
          dependencies: t.sources.map((s) => s.file)
        });
      } catch {
        continue;
      }
    }
    return () => {
      const now = this.catalog.read();
      return entries.filter((e) => {
        try {
          return (
            now.topics.some((t) => t.file === e.file && t.version === e.catalogVersion) &&
            inspectTarget(this.root, e.file).identity === e.identity &&
            e.dependencies.every(
              (f) =>
                now.files[f] === catalog.files[f] && inspectTarget(this.root, f).identity === versions.get(f)?.identity
            )
          );
        } catch {
          return false;
        }
      });
    };
  }

  async prepare(job: KnowledgeJob, read: ReadMaterial) {
    const data = this.catalog.read();
    requireInput(
      typeof job.purpose === "string" &&
        !!job.purpose.trim() &&
        job.purpose.length <= 2000 &&
        typeof job.question === "boolean"
    );
    requireInput(
      Array.isArray(job.files) &&
        job.files.length > 0 &&
        job.files.length <= maxBatch &&
        new Set(job.files.map((f) => f.file)).size === job.files.length
    );
    requireInput(!job.split || (!job.update && !job.question));
    requireInput(!job.includePrevious || !!job.update);
    let extraSize = 0;
    if (job.references) {
      requireInput(job.question && Array.isArray(job.references) && job.references.length <= 4);
      for (const ref of job.references) {
        const current = data.topics.find((t) => t.file === ref.file);
        requireInput(current && typeof ref.content === "string");
        const item = this.effective(current, ref.content);
        requireInput(
          hash(ref.content) === item.version &&
            item.sources.every((s) => job.files.some((f) => f.file === s.file && f.version === s.version)) &&
            (await this.topicText(item.file)) === ref.content,
          "Topic changed"
        );
        extraSize += ref.content.length;
      }
    }
    if (job.update) {
      requireInput(!job.question && data.topics.some((t) => t.file === job.update!.file));
      const current = data.topics.find((t) => t.file === job.update?.file)!;
      requireInput((await this.topicText(job.update.file)) === job.update.content, "Topic changed");
      const target = this.effective(current, job.update.content);
      if (job.includePrevious)
        requireInput(
          target.sources.every((s) => job.files.some((f) => f.file === s.file)),
          "Source removed"
        );
    }
    const documents: InputDocument[] = [];
    for (const { file, version } of job.files) {
      requireInput(validSource(file) && data.files[file]);
      const { doc } = await this.load(file, read);
      requireInput(doc && doc.version === version, "Source changed");
      documents.push(doc);
    }
    requireInput(
      documents.reduce(
        (n, d) => n + d.lines.reduce((l, p) => l + p.text.length + p.loc.length + 32, 0),
        job.includePrevious ? (job.update?.content?.length ?? 0) : extraSize
      ) < 180000,
      "Batch too large"
    );
    return documents;
  }
  stage(job: KnowledgeJob, result: Awaited<ReturnType<typeof runKnowledgeAgent>>, reserved = new Set<string>()) {
    const { thread } = result;
    const items = this.pending.read();
    const data = this.catalog.read();
    const group = randomUUID();
    const batch: KnowledgeDraft[] = [];
    for (const { title, body, citations, sources, aliases } of [result, ...("more" in result ? result.more : [])]) {
      const stem = [...normalizeFileNameSegment(title)].slice(0, 50).join("");
      let file = job.update?.file;
      if (!file) {
        const name = isValidWorkspaceEntryName(stem) ? stem : "Topic";
        for (let i = 1; i <= 1000; i++) {
          const candidate = "Wiki/" + name + (i === 1 ? "" : " (" + i + ")") + ".md";
          if (
            !reserved.has(candidate.normalize().toLowerCase()) &&
            ![...batch, ...items, ...data.topics].some((t) => t.file.toLowerCase() === candidate.toLowerCase()) &&
            !inspectTarget(this.root, candidate).exists
          ) {
            file = candidate;
            break;
          }
        }
      }
      requireInput(file && validTopic(file));
      const refs = citations.map(
        (c, i) => "[" + (i + 1) + "] " + refLink(c.file) + " · " + escape(c.loc) + " — " + escape(c.text)
      );
      const after =
        "# " +
        escape(title) +
        "\n\n" +
        body +
        "\n\n## " +
        (/[\u3400-\u9fff]/.test(body) ? "来源" : "Sources") +
        "\n\n" +
        refs.join("\n\n") +
        "\n";
      const draft = {
        id: randomUUID(),
        group,
        file,
        aliases,
        sources,
        citations,
        before: job.update?.content ?? null,
        after,
        updated: Date.now(),
        purpose: job.purpose,
        question: job.question,
        thread,
        version: hash(after)
      };
      batch.push(draft);
    }
    this.pending.write([...batch, ...items]);
    return batch[0];
  }
  async relink(old: string, file: string) {
    const data = this.catalog.read();
    requireInput(validSource(old) && data.files[old] && validSource(file) && !inspectTarget(this.root, old).exists);
    const { target, exists, identity } = inspectTarget(this.root, file);
    requireInput(exists && lstatSync(target).size <= 32 * 1024 * 1024);
    const version = hash(await readFile(target));
    const drafts: KnowledgeDraft[] = [];
    const group = randomUUID();
    for (const current of data.topics) {
      const before = await this.topicText(current.file);
      const topic = this.effective(current, before);
      const source = topic.sources.find((s) => s.file === old);
      if (!source) continue;
      requireInput(source.version === version, "Different contents");
      requireInput(before !== null && !topic.sources.some((s) => s.file === file), "Topic changed");
      const after = before.replaceAll(refLink(old), () => refLink(file));
      requireInput(!topic.citations.some((c) => c.file === old) || after !== before, "Topic changed");
      drafts.push({
        ...topic,
        group,
        id: randomUUID(),
        version: hash(after),
        question: false,
        purpose: "更新来源路径 · " + old + " → " + file,
        relink: old,
        before,
        after,
        updated: Date.now(),
        citations: topic.citations.map((c) => (c.file === old ? { ...c, file } : c)),
        sources: topic.sources.map((s) => (s.file === old ? { ...s, file } : s))
      });
    }
    requireInput(drafts.length > 0, "Different contents");
    requireInput(inspectTarget(this.root, file).identity === identity && !inspectTarget(this.root, old).exists);
    this.select([file], true);
    this.pending.write([...drafts, ...this.pending.read().filter((d) => d.relink !== old)]);
  }

  async apply(id: string, save: Save, replacement?: string) {
    const d = this.pending.read().find((d) => d.id === id);
    requireInput(d);
    const data = this.catalog.read();
    const identities = new Map<string, string>();
    for (const s of d.sources) {
      requireInput(data.files[s.file], "Source removed");
      const { target, identity, exists } = inspectTarget(this.root, s.file);
      requireInput(
        exists && lstatSync(target).size <= 32 * 1024 * 1024 && hash(await readFile(target)) === s.version,
        "Source changed"
      );
      identities.set(s.file, identity);
    }
    const valid = () => Array.from(identities).every(([f, v]) => inspectTarget(this.root, f).identity === v);
    requireInput((await this.topicText(d.file)) === d.before && valid(), "Topic changed");
    inspectTarget(this.root, d.file, true);
    const { file, aliases, sources, citations } = d;
    const after = replacement ?? d.after;
    requireInput(typeof after === "string" && after.trim() && after.length <= 250000 && !after.includes("\0"));
    const version = hash(after);
    if (d.relink) requireInput(!inspectTarget(this.root, d.relink).exists, "Source changed");
    const topic = { file, aliases, sources, citations, version, updated: Date.now() };
    const next = { files: data.files, topics: [topic, ...data.topics.filter((t) => t.file !== file)] };
    if (d.relink && !next.topics.some((t) => t.sources.some((s) => s.file === d.relink))) delete next.files[d.relink];
    requireInput(Buffer.byteLength(JSON.stringify(next)) <= maxMetadata, "Storage full");
    const previous = data.topics.find((t) => t.file === file);
    if (previous && previous.version !== version) this.snapshot(file, previous.version).write(previous);
    if (d.before !== after)
      await save(
        { groupId: d.group ?? d.id, goal: d.purpose, sources: d.sources.map((s) => s.file) },
        { file, before: d.before, after, reason: d.purpose, action: d.before === null ? "create" : "edit" },
        valid
      );
    this.catalog.write(next);
    this.reject(id);
  }
}
