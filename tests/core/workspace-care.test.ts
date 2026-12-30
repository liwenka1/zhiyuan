import { afterEach, beforeEach, expect, it } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
  utimesSync,
  linkSync
} from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import { NoteHistory, activity } from "../../apps/desktop/src/main/collaboration/history";
import { KnowledgeLibraries } from "../../apps/desktop/src/main/collaboration/knowledge-libraries";
import { historyStorage } from "../../apps/desktop/src/main/collaboration/history-storage";
let root: string, privateRoot: string, history: NoteHistory, libs: KnowledgeLibraries;
const file = (...parts: string[]) => path.join(root, ".zhiyuan", ...parts);
const store = (token?: string) => historyStorage(root, () => true, token);
const add = (name: string) => {
  const task = activity({ scope: "workspace", folder: "", ids: [name], goal: "update " + name });
  history.begin(task, { before: "same", after: name, file: name, action: "edit", reason: "edit" }).commit(null);
  return task.groupId;
};
const age = (f: string) => utimesSync(f, new Date(0), new Date(0));
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "local-care-"));
  privateRoot = path.join(root, "private");
  mkdirSync(privateRoot);
  history = new NoteHistory(root);
  libs = new KnowledgeLibraries(root, privateRoot);
  writeFileSync(path.join(root, "a.md"), "original");
});
afterEach(() => rmSync(root, { force: true, recursive: true }));
it("isolates a truncated task and preserves the damaged original when recovering", async () => {
  const first = add("a.md");
  add("b.md");
  const f = file("tasks", first + ".json");
  writeFileSync(f, "{");
  const result = await history.page();
  expect(result.items.map((x) => x.file)).toEqual(["b.md"]);
  expect(history.get(result.items[0].id).after).toBe("b.md");
  expect(() => history.restore({ id: result.items[0].id, head: result.items[0].id, side: "before" })).toThrow(
    /Incomplete/
  );
  const issue = result.issues[0];
  expect(issue.id).toBe(first);
  expect(issue.backup).toBeDefined();
  history.issue(first).recover(issue.backup?.token);
  expect((await history.page()).items.length).toBe(2);
  const original = readdirSync(file("tasks")).find((v) => v.endsWith(".damaged"))!;
  expect(readFileSync(file("tasks", original), "utf8")).toBe("{");
  expect(readFileSync(path.join(root, "a.md"), "utf8")).toBe("original");
});
it("rejects stale confirmation, bad mirrors and unsafe source links", () => {
  const group = add("a.md"),
    f = file("tasks", group + ".json"),
    original = readFileSync(f);
  writeFileSync(f, "{");
  const broken = history.issue(group);
  writeFileSync(f, original);
  expect(() => broken.recover(broken.issue.backup?.token)).toThrow();
  expect(readFileSync(f)).toEqual(original);
  writeFileSync(f, "{");
  writeFileSync(f + ".bak", "{}");
  expect(history.issue(group).issue.backup).toBeUndefined();
  rmSync(f);
  linkSync(path.join(root, "a.md"), f);
  expect(history.list().issues.length).toBe(1);
  expect(() => history.issue(group).recover("x")).toThrow();
  expect(readFileSync(path.join(root, "a.md"), "utf8")).toBe("original");
});
it("isolates a damaged library, skips it in cross-search and protects it from changes", async () => {
  const bad = libs.create("坏库");
  for (const id of ["main", bad]) libs.get(id).select(["a.md"], true);
  const f = file("knowledge", "libraries", bad, "index.json");
  writeFileSync(f, "{");
  const listing = libs.directory();
  expect(listing[0].files).toEqual(["a.md"]);
  expect(listing[1].problem?.kind).toBe("library");
  expect(() => libs.delete(bad)).toThrow();
  expect(() => libs.get(bad).select(["a.md"], false)).toThrow();
  const results = await libs.search({ library: "all", query: "a.md" }, async () => undefined);
  expect(results.hits[0]?.libraries).toEqual(["main"]);
  libs.problem(bad)!.recover(listing[1].problem?.backup?.token);
  expect(libs.directory()[1].files).toEqual(["a.md"]);
  expect(readFileSync(path.join(root, "a.md"), "utf8")).toBe("original");
});
it("keeps a damaged registry and preserves a user-assigned name on repair", () => {
  libs.rename("main", "默认知识库");
  const f = file("knowledge", "libraries", "index.json");
  writeFileSync(f, "[");
  const damaged = libs.problem()!;
  expect(() => libs.create("x")).toThrow();
  expect(readFileSync(f, "utf8")).toBe("[");
  damaged.recover(damaged.issue.backup?.token);
  expect(libs.list()[0].builtIn).toBeUndefined();
});
it("reclaims only aged unreferenced snapshots and refuses a changed review", async () => {
  add("a.md");
  add("b.md");
  const keep = readdirSync(file("objects"));
  const name = createHash("sha256").update("orphan").digest("hex");
  const extra = file("objects", name);
  writeFileSync(extra, gzipSync("orphan"));
  expect((await store()).orphans).toBe(0);
  for (const f of [...keep, name]) age(file("objects", f));
  const report = await store();
  expect(report.orphans).toBe(1);
  add("c.md");
  await expect(store(report.token)).rejects.toThrow(/changed/);
  expect(existsSync(extra)).toBe(true);
  expect((await store((await store()).token)).orphans).toBe(0);
  expect(existsSync(extra)).toBe(false);
  for (const item of history.list().items) expect(history.get(item.id).before).toBe("same");
});
it("never removes unrelated or damaged files with object-like names", async () => {
  add("a.md");
  const other = file("objects", "a".repeat(64));
  writeFileSync(other, "unknown");
  age(other);
  const report = await store();
  expect(report.blocked).toBe(true);
  await expect(store(report.token)).rejects.toThrow();
  expect(readFileSync(other, "utf8")).toBe("unknown");
});
it("blocks cleanup while pending or damaged records might reference content", async () => {
  const id = add("a.md");
  const task = activity({ scope: "workspace", folder: "", ids: ["b.md"], goal: "pending" });
  const write = history.begin(task, { before: "same", after: "c", file: "b.md", action: "edit", reason: "" });
  expect((await store()).blocked).toBe(true);
  write.cancel();
  expect((await store()).blocked).toBe(false);
  writeFileSync(file("tasks", id + ".json"), "{");
  expect((await store()).blocked).toBe(true);
  await expect(historyStorage(root, () => false)).rejects.toThrow();
});
it("yields when opening a large archive and never loses a concurrent publication", async () => {
  for (let i = 0; i < 260; i++) add("document-" + i + ".md");
  const run = history.page();
  add("later.md");
  await run;
  expect((await history.page()).items[0].file).toBe("later.md");
  expect((await history.page(undefined, "document-25.md")).items).toHaveLength(1);
});
