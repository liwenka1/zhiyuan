import { describe, it, beforeEach, afterEach, expect, vi } from "vitest";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  rmSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  renameSync,
  linkSync,
  symlinkSync,
  cpSync,
  existsSync
} from "node:fs";
import path from "node:path";
import { RoleMemory, GrantedMemory } from "../../apps/desktop/src/main/collaboration/role-memory";
import { KnowledgeLibraries } from "../../apps/desktop/src/main/collaboration/knowledge-libraries";
import { KnowledgeStore } from "../../apps/desktop/src/main/collaboration/knowledge-store";
import type { Entry, Activity } from "../../apps/desktop/src/main/collaboration/history";
import type { KnowledgeJob } from "@shared/knowledge";
import { validateScope } from "../../apps/desktop/src/main/collaboration/review";
import { validateResources } from "../../apps/desktop/src/main/collaboration/resources";

describe("file-backed knowledge workspace", () => {
  let tmp: string, root: string, privateDir: string, store: KnowledgeStore;
  const file = (name: string) => path.join(root, name);
  const read = async () => undefined;
  const view = () => store.view(read);
  const save = async (_task: Activity, e: Entry, valid: () => boolean) => {
    expect(valid()).toBe(true);
    writeFileSync(file(e.file), e.after!);
  };
  const draft = async (purpose = "整理预算", update?: string) => {
    const current = await view();
    const files = current.sources.filter((s) => s.version);
    const job: KnowledgeJob = {
      purpose,
      files,
      question: false,
      update: update ? { file: update, content: current.topics.find((t) => t.file === update)!.content } : undefined
    };
    const docs = await store.prepare(job, read);
    return store.stage(job, {
      title: "预算",
      aliases: ["青屿成本"],
      body: "项目预算记录 [1] " + docs[0].lines[0].text,
      citations: docs.map((s) => ({ file: s.file, ...s.lines[0] })),
      sources: docs.map((s) => ({ file: s.file, version: s.version, summary: s.lines[0].text })),
      thread: undefined
    });
  };
  async function publish() {
    const d = await draft();
    await store.apply(d.id, save);
    return d;
  }
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "zy-kb-"));
    root = path.join(tmp, "知识 工作区");
    privateDir = path.join(tmp, "private");
    mkdirSync(root);
    mkdirSync(privateDir);
    writeFileSync(file("青屿.md"), "六月 42 万元");
    writeFileSync(file("内部.md"), "预留 6 万元");
    store = new KnowledgeStore(root, privateDir);
    store.select(["青屿.md", "内部.md"], true);
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));
  it("suspends a derived memory when an upstream file changes or is detached from its library", async () => {
    const d = await publish();
    const memory = new RoleMemory(root, privateDir);
    const statement = memory.change({
      type: "save",
      title: "已审阅",
      text: "按月核对",
      role: null,
      portable: false,
      source: { kind: "wiki", file: d.file, digest: d.version, library: "main" }
    }).entries[0];
    const grant = new GrantedMemory(memory, { entries: [statement], suggestions: false }, vi.fn());
    expect(JSON.stringify(grant.catalog())).not.toContain("青屿");
    writeFileSync(file("青屿.md"), "六月 43 万元");
    expect(() => grant.catalog()).toThrow();
    expect(memory.list().entries[0].stale).toBe(true);
    writeFileSync(file("青屿.md"), "六月 42 万元");
    expect(memory.list().entries[0].stale).toBe(false);
    store.select(["内部.md"], false);
    expect(memory.list().entries[0].stale).toBe(true);
    expect(() => grant.catalog()).toThrow();
  });
  it("keeps library names separate from ids and paths, including after reopening", async () => {
    const libs = new KnowledgeLibraries(root, privateDir);
    const id = libs.create("  Plan  ");
    expect(() => libs.create("plan")).toThrow();
    expect(() => libs.rename(id, "   ")).toThrow();
    expect(() => libs.get("../main")).toThrow();
    expect(() => libs.get("all")).toThrow();
    libs.rename(id, "方案 / 复核");
    libs.get(id).select(["内部.md"], true);
    expect(new KnowledgeLibraries(root, privateDir).directory()[1]).toMatchObject({
      id,
      name: "方案 / 复核",
      files: ["内部.md"]
    });
    libs.delete("main");
    expect(() => libs.get("main")).toThrow();
    expect(() => libs.delete(id)).toThrow();
    expect(readFileSync(file("内部.md"), "utf8")).toContain("预留");
    await expect(libs.share(["main"], new Set())).rejects.toThrow();
  });
  it("deduplicates shared originals across pages and extracts them only once per revision", async () => {
    const libs = new KnowledgeLibraries(root, privateDir);
    const main = libs.get("main");
    const id = libs.create("复核"),
      other = libs.get(id);
    writeFileSync(file("公开.pdf"), "v1");
    writeFileSync(file("独有.md"), "匹配 B");
    main.select(["公开.pdf"], true);
    other.select(["公开.pdf", "独有.md"], true);
    const probe = vi.fn(async () => Array.from({ length: 52 }, (_, i) => ({ text: "匹配 " + i, loc: "p." + (i + 1) })));
    await Promise.all([main.view(probe), other.view(probe)]);
    const search = (offset = 0) => libs.search({ library: "all", query: "匹配", offset }, probe);
    const first = await search();
    expect(first.total).toBe(53);
    expect(first.hits[0].libraries).toEqual(["main", id]);
    expect((await search(50)).hits.map((h) => h.file)).toEqual(["公开.pdf", "公开.pdf", "独有.md"]);
    expect(probe).toHaveBeenCalledTimes(1);
    writeFileSync(file("公开.pdf"), "version 2");
    await search();
    expect(probe).toHaveBeenCalledTimes(2);
    expect((await libs.search({ library: "main", query: "匹配 B" }, probe)).total).toBe(0);
    other.select(["公开.pdf"], false);
    expect((await search()).hits[0].libraries).toEqual(["main"]);
  });
  it("does not mix drafts, source permissions, grants or same-named topics", async () => {
    const libs = new KnowledgeLibraries(root, privateDir);
    const a = await draft();
    const id = libs.create("财务"),
      other = libs.get(id);
    expect((await other.view(read)).drafts).toEqual([]);
    await expect(other.apply(a.id, save)).rejects.toThrow();
    await expect(other.prepare({ files: a.sources, question: true, purpose: "Q" }, read)).rejects.toThrow();
    const allowed = new Set(a.sources.map((s) => s.file));
    other.select([...allowed], true);
    const b = other.stage(
      { files: a.sources, question: false, purpose: "复核" },
      {
        title: "预算",
        aliases: ["检查"],
        body: "单独复核",
        sources: a.sources.map((s, i) => (i ? s : { ...s, summary: "库内独立摘要" })),
        citations: a.citations,
        thread: undefined
      },
      libs.reserved()
    );
    expect(b.file).not.toBe(a.file);
    await store.apply(a.id, save);
    await other.apply(b.id, save);
    expect((await libs.search({ library: "all", query: "库内独立摘要" }, read)).total).toBe(1);
    expect((await libs.search({ library: "main", query: "库内独立摘要" }, read)).total).toBe(0);
    const one = await libs.share(["main"], allowed),
      two = await libs.share([id], allowed),
      both = await libs.share(["main", id], allowed);
    expect(one.names()).toEqual(["默认知识库"]);
    expect(one.read({}).items?.map((i) => i.file)).toEqual([a.file]);
    expect(two.read({}).items?.map((i) => i.file)).toEqual([b.file]);
    expect(both.read({}).items).toHaveLength(2);
    expect(both.read({ library: "财务" }).items).toHaveLength(1);
    const ref = two.read({}).items![0].ref;
    expect(() => one.read({ ref })).toThrow();
    expect(() => one.read({ library: "财务" })).toThrow();
    expect(two.read({ ref }).text).toContain("单独复核");
    await expect(
      other.prepare(
        { files: a.sources, question: true, purpose: "Q", references: [{ file: a.file, content: a.after }] },
        read
      )
    ).rejects.toThrow();
    libs.rename(id, "税务");
    expect(two.read({ ref }).text).toContain("复核");
    other.select(["内部.md"], false);
    expect(() => two.read({ ref })).toThrow();
    expect(both.read({}).items).toHaveLength(1);
    other.select(["内部.md"], true);
    expect(() => two.read({ ref })).toThrow();
    const renewed = await libs.share([id], allowed);
    expect(renewed.read({}).items).toHaveLength(1);
    libs.delete(id);
    libs.create("税务");
    expect(renewed.names()).toEqual([]);
    expect(renewed.read({}).items).toEqual([]);
    expect(readFileSync(file(b.file), "utf8")).toEqual(b.after);
    expect(one.read({}).items).toHaveLength(1);
  });
  it("indexes before running a model and excludes hidden, unsupported or generated material", async () => {
    expect((await store.search({ query: "六月" }, read)).hits[0].loc).toBe("L1");
    expect((await view()).topics).toEqual([]);
    for (const f of [
      "../escape.md",
      ".zhiyuan/index.md",
      "node_modules/a.md",
      "Wiki/a.md",
      "wiki/secret.md",
      "bad.exe",
      "absent.md",
      "/etc/a.md",
      "a\\b.md"
    ])
      expect(() => store.select([f], true)).toThrow();
    linkSync(file("青屿.md"), file("linked.md"));
    expect(() => store.select(["linked.md"], true)).toThrow();
    expect((await view()).sources[0].state).toBe("unreadable");
  });
  it("persists pending work privately and carries the reviewed topic with a copied workspace", async () => {
    const d = await draft();
    expect(existsSync(file(d.file))).toBe(false);
    store = new KnowledgeStore(root, privateDir);
    expect((await view()).drafts[0].id).toBe(d.id);
    await store.apply(d.id, save);
    await draft("another");
    const moved = path.join(tmp, "moved");
    cpSync(root, moved, { recursive: true });
    store = new KnowledgeStore(moved, privateDir);
    const s = await view();
    expect(s.drafts).toHaveLength(0);
    expect(s.topics[0].state).toBe("current");
    expect((await store.search({ query: "青屿成本" }, read)).hits[0].file).toBe(d.file);
    expect((await store.search({ query: "预留" }, read)).hits.map((h) => h.kind)).toEqual(
      expect.arrayContaining(["topic", "source"])
    );
  });
  it("refuses a file substituted after review and never overwrites an occupied output", async () => {
    const d = await draft();
    mkdirSync(file("Wiki"));
    writeFileSync(file(d.file), "user text");
    expect((await view()).drafts[0].conflict).toBe(true);
    await expect(store.apply(d.id, save)).rejects.toThrow();
    expect(readFileSync(file(d.file), "utf8")).toBe("user text");
    const next = await draft();
    expect(next.file).toBe("Wiki/预算 (2).md");
    writeFileSync(file("青屿.md"), "七月 45 万元");
    await expect(store.apply(next.id, save)).rejects.toThrow("Source changed");
    expect(existsSync(file(next.file))).toBe(false);
  });
  it("alerts on changed sources and user revisions, allows manual merge, protects later edits", async () => {
    const d = await publish();
    writeFileSync(file("青屿.md"), "七月 45 万元");
    expect((await view()).topics[0].state).toBe("stale");
    const proposed = await draft("update", d.file);
    const changed = d.after + "\n内部补充";
    writeFileSync(file(d.file), changed);
    await expect(store.apply(proposed.id, save)).rejects.toThrow();
    store.reject(proposed.id);
    const fresh = await draft("review", d.file);
    expect(fresh.before).toBe(changed);
    await store.apply(fresh.id, save, fresh.after + "\n内部补充");
    expect((await view()).topics[0].content).toContain("内部补充");
    expect((await view()).topics[0].state).toEqual("current");
    writeFileSync(file(d.file), "manual");
    expect((await view()).topics[0].state).toEqual("edited");
  });
  it("only exposes approved, current, dependency-complete topics, including after revocation", async () => {
    const d = await publish();
    const full = new Set(["青屿.md", "内部.md"]);
    const share = async (allowed: Set<string>) =>
      (await new KnowledgeLibraries(root, privateDir).share(["main"], allowed)).read;
    const a = await share(full),
      b = await share(new Set(["青屿.md"]));
    const ref = a({}).items![0].ref;
    expect(JSON.stringify(a({ ref }))).toContain("预留");
    expect(JSON.stringify(b({}))).not.toContain(d.file);
    expect(() => b({ ref })).toThrow();
    await draft("not available");
    expect(JSON.stringify(a({}))).not.toContain("not available");
    store.select(["内部.md"], false);
    expect(() => a({ ref })).toThrow();
    expect((await view()).topics[0].state).toBe("stale");
    store.select(["内部.md"], true);
    expect(() => a({ ref })).toThrow();
    expect((await share(full))({ query: "青屿成本" })).toMatchObject({ items: [{ file: d.file }] });
    writeFileSync(file("内部.md"), "私人补充");
    expect(() => a({ ref })).toThrow();
    const fresh = await share(full);
    expect(() => fresh({ ref })).toThrow();
  });
  it("does not send mixed previous text with partial scope or share a selection as a whole note", async () => {
    const d = await publish();
    const files = (await view()).sources.slice(0, 1);
    await expect(
      store.prepare(
        {
          purpose: "rewrite",
          question: false,
          files,
          update: { file: d.file, content: d.after },
          includePrevious: true
        },
        read
      )
    ).rejects.toThrow();
    expect(() =>
      validateResources({ scope: "selection", folder: "", ids: ["青屿.md"], knowledge: ["main"] })
    ).toThrow();
    expect(() => validateResources({ scope: "project", folder: "", ids: ["青屿.md"], knowledge: ["main"] })).toThrow();
  });
  it("refreshes only invalidated document extractions, with exact page lookup", async () => {
    const extract = vi.fn(async () =>
      Array.from({ length: 108 }, (_, i) => ({ loc: "p." + (i + 1), text: "page " + (i + 1) }))
    );
    writeFileSync(file("paper.pdf"), "one");
    store.select(["paper.pdf"], true);
    await store.view(extract);
    const hit = await store.search({ file: "paper.pdf", query: "", loc: "p.101" }, extract);
    expect(hit.start).toBe(100);
    expect(hit.hits[0].text).toBe("page 101");
    expect(extract).toHaveBeenCalledTimes(1);
    writeFileSync(file("paper.pdf"), "two");
    await store.view(extract);
    expect(extract).toHaveBeenCalledTimes(2);
  });
  it("cannot authorize a source switched while a document is being extracted", async () => {
    writeFileSync(file("paper.pdf"), "one");
    store.select(["paper.pdf"], true);
    const result = await store.view(async () => {
      writeFileSync(file("paper.pdf"), "replaced");
      return [{ loc: "p.1", text: "unsafe" }];
    });
    expect(result.sources.at(-1)?.state).toBe("unreadable");
  });
  it("links a moved source only when the contents match, via a reviewable local change", async () => {
    const d = await publish();
    renameSync(file("内部.md"), file("新的 (1).md"));
    expect((await view()).topics[0].state).toBe("stale");
    await expect(store.relink("内部.md", "青屿.md")).rejects.toThrow();
    await store.relink("内部.md", "新的 (1).md");
    const pending = (await view()).drafts[0];
    expect(pending.after).toContain("%281%29.md");
    expect(readFileSync(file(d.file), "utf8")).toBe(d.after);
    await store.apply(pending.id, save);
    const after = await view();
    expect(after.topics[0].state).toBe("current");
    expect(after.sources.map((s) => s.file)).not.toContain("内部.md");
    expect(after.topics[0].citations[1].file).toBe("新的 (1).md");
  });
  it("rejects path traversal and redirected metadata or output directories", async () => {
    const d = await draft();
    symlinkSync(privateDir, file("Wiki"), "dir");
    await expect(store.apply(d.id, save)).rejects.toThrow();
    expect(existsSync(path.join(privateDir, "预算.md"))).toBe(false);
    const catalog = file(".zhiyuan/knowledge/index.json");
    writeFileSync(catalog, JSON.stringify({ files: ["../private.md"], topics: [] }));
    await expect(view()).rejects.toThrow();
    rmSync(catalog);
    symlinkSync(file("内部.md"), catalog);
    await expect(view()).rejects.toThrow();
  });
  it("keeps a draft when the guarded history write fails", async () => {
    const d = await draft();
    await expect(
      store.apply(d.id, async () => {
        throw new Error("busy");
      })
    ).rejects.toThrow("busy");
    expect((await view()).drafts[0].id).toBe(d.id);
    expect((await view()).topics).toEqual([]);
  });

  it("retains the matching citations when a previous knowledge version is restored", async () => {
    const initial = await publish();
    writeFileSync(file("青屿.md"), "七月 45 万元");
    const next = await draft("更新", initial.file);
    await store.apply(next.id, save);
    expect((await view()).topics[0].sources[0].summary).toMatch(/45/);
    writeFileSync(file(initial.file), initial.after);
    const seen = (await view()).topics[0];
    expect(seen.sources[0].summary).toMatch(/42/);
    expect(seen.citations[0].text).toMatch(/42/);
    expect(seen.state).toBe("stale");
    expect((await store.grant(new Set(["青屿.md", "内部.md"])))()).toEqual([]);
  });
  it("rejects a topic in a normal note or project grant", () => {
    for (const scope of ["workspace", "project"] as const)
      expect(() => validateScope({ ids: ["Wiki/预算.md"], scope, folder: "" })).toThrow();
  });
  it("shares extraction across concurrent requests without caching an unreadable response", async () => {
    writeFileSync(file("plan.pdf"), "example");
    store.select(["plan.pdf"], true);
    const probe = vi.fn(async () => [{ loc: "p.1", text: "location" }]);
    await Promise.all([store.view(probe), store.search({ query: "location" }, probe), store.view(probe)]);
    expect(probe).toHaveBeenCalledTimes(1);
    writeFileSync(file("plan.pdf"), "changed");
    expect((await store.view(read)).sources.at(-1)?.state).toBe("unreadable");
    expect((await store.search({ query: "location" }, probe)).hits).toHaveLength(1);
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it("does not index an incomplete sample of an oversized note", async () => {
    writeFileSync(file("青屿.md"), "x\n".repeat(20000) + "last");
    expect((await view()).sources[0].state).toBe("large");
    expect((await store.search({ query: "last" }, read)).hits).toHaveLength(0);
  });
  it("checks prior topic scope and stages split pages in a shared activity without overwriting", async () => {
    const topic = await publish();
    const files = (await view()).sources;
    const question = {
      question: true,
      purpose: "核对",
      files,
      references: [{ file: topic.file, content: topic.after }]
    };
    await expect(store.prepare(question, read)).resolves.toHaveLength(2);
    await expect(store.prepare({ ...question, files: files.slice(1) }, read)).rejects.toThrow();
    await expect(
      store.prepare({ ...question, references: [{ file: topic.file, content: "edited" }] }, read)
    ).rejects.toThrow();
    const page = { title: "副题", body: "一", sources: topic.sources, citations: topic.citations, aliases: [] };
    const first = store.stage(
      { files, question: false, split: true, purpose: "拆分" },
      { ...page, thread: undefined, more: [{ ...page, body: "二" }] }
    );
    const [one, two] = (await view()).drafts;
    expect(one.id).toBe(first.id);
    expect(one.group).toBeTruthy();
    expect(one.group).toBe(two.group);
    expect(one.file).not.toEqual(two.file);
    await store.apply(two.id, save);
    store.reject(one.id);
    expect((await view()).topics).toHaveLength(2);
    expect(existsSync(file(one.file))).toBe(false);
  });

  it("reports identical contents and navigates to the exact chunk of a long source page", async () => {
    writeFileSync(file("复制.md"), readFileSync(file("青屿.md")));
    writeFileSync(file("长.pdf"), "fixture");
    store.select(["复制.md", "长.pdf"], true);
    const extract = vi.fn(async () => [{ loc: "p.7", text: "A".repeat(4160) + "keyword" }]);
    const state = await store.view(extract);
    expect(state.sources.find((s) => s.file === "复制.md")?.sameAs).toBe("青屿.md");
    expect((await store.search({ query: "keyword" }, extract)).hits[0].loc).toBe("p.7 · 2");
    expect(extract).toHaveBeenCalledTimes(1);
  });
});
