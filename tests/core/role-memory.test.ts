import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  cpSync,
  symlinkSync,
  readdirSync,
  existsSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { RoleMemory, GrantedMemory, sourceVersion } from "../../apps/desktop/src/main/collaboration/role-memory";
import { AccessInbox } from "../../apps/desktop/src/main/collaboration/inbox";
import { validateScope, NoteReview } from "../../apps/desktop/src/main/collaboration/review";
import { SharedResources } from "../../apps/desktop/src/main/collaboration/resources";
import {
  latest,
  rankedMemories,
  memoryRef,
  type MemorySource,
  type MemoryRef,
  type MemoryShare
} from "@shared/role-memory";
import type { ShareNotes } from "@shared/collaboration";

let dir: string, root: string, local: string, store: RoleMemory;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "zy-role-"));
  root = path.join(dir, "paper");
  local = path.join(dir, "local");
  mkdirSync(root);
  mkdirSync(local);
  store = new RoleMemory(root, local);
});
afterEach(() => rmSync(dir, { force: true, recursive: true }));
function role(name = "测试") {
  return store.change({ type: "role", name, brief: name + "说明", active: true }).roles.find((x) => x.name === name)!;
}
function add(
  title: string,
  owner: string | null = null,
  portable = false,
  dependency?: MemoryRef,
  source?: MemorySource
) {
  return store
    .change({ type: "save", role: owner, title, text: title + "正文", portable, dependency, source })
    .entries.find((x) => latest(x).title === title)!;
}
function share(entries: MemoryRef[], role?: MemoryRef, suggestions = false): MemoryShare {
  return { role: role && memoryRef(role), entries: entries.map(memoryRef), suggestions };
}
const grant = (g: MemoryShare) => new GrantedMemory(store, g, vi.fn());
it("does not create files on read and keeps private records and drafts out of workspace copies", () => {
  expect(store.list().entries).toEqual([]);
  expect(readdirSync(root)).toEqual([]);
  const qa = role();
  add("private", qa.id);
  add("portable", null, true, undefined, { kind: "archive", group: randomUUID(), quote: "secret" });
  store.suggest({ title: "pending", text: "secret" }, qa.id, { kind: "agent" });
  const copy = path.join(dir, "copy");
  cpSync(root, copy, { recursive: true });
  const other = new RoleMemory(copy, local).list();
  expect(other.roles).toEqual([qa]);
  expect(other.entries.map((x) => latest(x).title)).toEqual(["portable"]);
  expect(other.suggestions).toEqual([]);
  expect(JSON.stringify(other)).not.toContain("secret");
  expect(new RoleMemory(root, local).list()).toEqual(store.list());
});
it("does not reuse local memories when a workspace is replaced at the same path", () => {
  add("private");
  rmSync(root, { recursive: true });
  mkdirSync(root);
  expect(() => store.list()).toThrow();
  expect(new RoleMemory(root, local).list().entries).toHaveLength(0);
});
it("scopes every grant and suggestion to one role, omits source information and unselected rows", () => {
  const qa = role(),
    design = role("设计");
  const common = add("连接", null, true);
  const qaTest = add("聚焦", qa.id, false, common, { kind: "task", quote: "hidden" });
  const ui = add("悬停", design.id);
  expect(() => grant(share([ui], qa))).toThrow();
  expect(() => grant(share([qaTest]))).toThrow();
  expect(() => grant(share([common, common], qa))).toThrow();
  const first = grant(share([common, qaTest], qa, true)),
    second = grant(share([ui], design));
  expect(first.receipt.delivered).toBe(false);
  const data = first.catalog();
  expect(first.receipt.delivered).toBe(true);
  expect(data.entries.map((x) => x.text)).toEqual(["连接正文", "聚焦正文"]);
  for (const token of [qa.id, common.id, "hidden", "悬停", "设计"]) expect(JSON.stringify(data)).not.toContain(token);
  expect(second.catalog().entries.map((x) => x.text)).toEqual(["悬停正文"]);
  const change = { scope: "role", ref: "m2", title: "聚焦", text: "新预期" };
  expect(() => second.propose(change)).toThrow();
  expect(() => first.propose({ ...change, ref: "m1" })).toThrow();
  expect(() => first.propose({ ...change, ref: ui.id })).toThrow();
  expect(() => first.propose({ ...change, ref: "m3" })).toThrow();
  first.propose(change);
  first.propose(change);
  expect(store.list().suggestions).toHaveLength(1);
  const draft = store.list().suggestions[0];
  expect(draft.target).toEqual(memoryRef(qaTest));
  expect(first.catalog().entries[1].text).toBe("聚焦正文");
  store.change({
    type: "save",
    draft,
    base: qaTest,
    role: qa.id,
    portable: false,
    title: draft.title,
    text: draft.text
  });
  expect(store.list().suggestions).toHaveLength(0);
  expect(() => first.catalog()).toThrow();
  expect(() => first.propose(change)).toThrow();
  expect(second.catalog().role?.name).toBe("设计");
});
it("invalidates a role grant on disable and never revives it when re-enabled", () => {
  const qa = role();
  const g = grant(share([], qa, true));
  expect(() => g.propose({ scope: "role", title: "x", text: "y" })).toThrow();
  g.catalog();
  const base = store.change({ type: "role", base: qa, name: "测试", brief: qa.brief, active: false }).roles[0];
  expect(() => g.catalog()).toThrow();
  store.change({ type: "role", base, name: "测试", brief: qa.brief, active: true });
  expect(() => g.catalog()).toThrow();
  expect(() => role("测试 ")).toThrow();
});
it("compares expected versions, preserves history, and makes restores new revisions", () => {
  const one = add("rules", null, true);
  const second = new RoleMemory(root, local);
  const update = { type: "save" as const, base: one, role: null, title: "rules", text: "new", portable: true };
  const two = store.change(update).entries[0];
  expect(() => second.change({ ...update, text: "concurrent" })).toThrow();
  expect(() => second.change({ type: "forget", base: one })).toThrow();
  const three = store.change({ type: "restore", base: two, index: 0 }).entries[0];
  expect(three.versions.map((x) => x.text)).toEqual(["rules正文", "new", "rules正文"]);
  expect(three.stamp).not.toBe(one.stamp);
  const off = store.change({ type: "toggle", base: three, active: false }).entries[0];
  expect(() => grant(share([off]))).toThrow();
  store.change({ type: "forget", base: off });
  expect(readdirSync(path.join(root, ".zhiyuan", "memory"))).toEqual([]);
});
it("rejects restoring a previous title now used by a separate topic", () => {
  const first = add("启动");
  const changed = store.change({
    type: "save",
    base: first,
    role: null,
    portable: false,
    title: "启动回归",
    text: "规则"
  }).entries[0];
  add("启动");
  expect(() => store.change({ type: "restore", base: changed, index: 0 })).toThrow();
  expect(store.list().entries.find((x) => x.id === first.id)?.versions).toHaveLength(2);
});
it("deduplicates evidence without duplicating the rule, permits equivalent topics for different roles", () => {
  const qa = role(),
    first = add("Topic", qa.id);
  const action = {
    type: "save" as const,
    base: first,
    title: "Topic",
    text: "Topic正文",
    portable: false,
    role: qa.id
  };
  expect(store.change(action).entries[0].stamp).toBe(first.stamp);
  const newSource = store.change({ ...action, source: { kind: "task", group: randomUUID() } }).entries[0];
  expect(newSource.versions).toHaveLength(1);
  expect(latest(newSource).sources).toHaveLength(2);
  expect(() => add(" topic ", qa.id)).toThrow();
  expect(add("Topic", role("设计").id)).toBeDefined();
});
it("withholds stale evidence, dependent experiences, and secrets during conflict resolution", () => {
  const qa = role(),
    file = "service.ts";
  writeFileSync(path.join(root, file), "one");
  const common = add("规则", null, true, undefined, { kind: "task", file, digest: sourceVersion(root, file) });
  const experience = add("回归", qa.id, false, common);
  const g = grant(share([experience], qa));
  expect(g.catalog().entries[0].title).toBe("回归");
  writeFileSync(path.join(root, file), "changed");
  expect(() => g.catalog()).toThrow();
  expect(store.list().entries.every((x) => x.stale)).toBe(true);
  store.change({ type: "save", base: common, role: null, portable: true, title: "规则", text: "替代" });
  expect(store.list().entries.find((x) => x.id === experience.id)?.stale).toBe(true);
});
it("isolates a damaged entry, rejects symlinked roots and preserves the damaged original", () => {
  const common = add("A", null, true);
  add("B", null, true);
  const file = path.join(root, ".zhiyuan", "memory", common.id + ".json");
  writeFileSync(file, "bad");
  expect(store.list().entries).toHaveLength(1);
  expect(store.list().damaged).toBe(1);
  expect(() => grant(share([common]))).toThrow();
  expect(readFileSync(file, "utf8")).toBe("bad");
  symlinkSync(local, path.join(root, ".zhiyuan", "roles"), "dir");
  expect(() => role()).toThrow();
  expect(existsSync(path.join(local, "index.json"))).toBe(false);
});
it("orders Chinese and English matches within a role and excludes other roles", () => {
  const tester = role();
  add("连接更新");
  add("无关");
  add("Branch recovery", tester.id);
  add("连接更新", role("UX").id);
  expect(latest(rankedMemories(store.list(), tester.id, "复查连接更新")[0]).title).toBe("连接更新");
  expect(rankedMemories(store.list(), null, "复查连接更新")).toHaveLength(2);
  expect(latest(rankedMemories(store.list(), tester.id, "BRANCH")[0]).title).toBe("Branch recovery");
});
it("supports memory-only, read-only grants with no project path, notes or other implicit resources", () => {
  const memory = share([add("policy")]);
  const request: ShareNotes = {
    scope: "materials",
    ids: [],
    folder: "",
    memory,
    readOnly: true,
    requestId: "e".repeat(48)
  };
  validateScope(request);
  expect(() => validateScope({ ...request, readOnly: false })).toThrow();
  expect(() => validateScope({ ...request, requestId: undefined })).toThrow();
  expect(() => validateScope({ ...request, scope: "project", knowledge: ["main"], ids: ["file.ts"] })).toThrow();
  const resources = new SharedResources(
    root,
    request,
    async () => undefined,
    () => true
  );
  resources.memory = grant(memory);
  const review = new NoteReview(request, vi.fn(), undefined, undefined, randomUUID(), "project", resources);
  expect(review.call("catalog", {})).toMatchObject({
    count: 0,
    liveContext: false,
    memory: { entries: [{ title: "policy" }] }
  });
  expect(() => review.call("create", { name: "x.md", text: "new" })).toThrow();
  expect(() => review.call("suggest_memory", { title: "X", text: "Y", scope: "project" })).toThrow();
  expect(() => review.call("read", { ref: "n1" })).toThrow();
});
it("only accepts client-supplied conversation metadata for role hints", () => {
  const inbox = new AccessInbox(() => ({ windowId: 1, valid: () => true, changed: vi.fn() }));
  const owner = "b".repeat(64);
  const args = { role: "QA", goal: "review", threadId: randomUUID() };
  expect(() => inbox.dispatch("request", args, owner)).toThrow();
  const origin = { threadId: randomUUID(), turnId: randomUUID(), callId: "test" };
  inbox.dispatch("request", args, owner, origin);
  const offered = inbox.list(1)[0];
  expect(offered.role).toBe("QA");
  expect(JSON.stringify(offered)).not.toContain(origin.threadId);
  expect(inbox.find(1, offered.id).thread).toBe(origin.threadId);
  inbox.deny(1, offered.id);
  expect(inbox.dispatch("wait", { ticket: offered.id }, owner, origin)).toEqual({ state: "unavailable" });
});
it("keeps a second concurrent proposal pending until compared with the new head", () => {
  const qa = role(),
    base = add("重试", qa.id);
  const A = grant(share([base], qa, true)),
    B = grant(share([base], qa, true));
  A.catalog();
  B.catalog();
  const proposal = { scope: "role", ref: "m1", title: "重试" };
  A.propose({ ...proposal, text: "下次启动时重试" });
  B.propose({ ...proposal, text: "只允许手动重试" });
  const [a, b] = store.list().suggestions;
  const save = { type: "save" as const, portable: false, role: qa.id, title: a.title };
  const current = store.change({ ...save, base, draft: a, text: a.text }).entries[0];
  const pending = { ...save, base: current, draft: b, text: b.text };
  expect(() => store.change(pending)).toThrow(/Compare/);
  expect(() => store.change({ ...pending, compared: base.stamp })).toThrow(/Compare/);
  expect(store.list().suggestions.map((x) => x.id)).toEqual([b.id]);
  const updated = store.change({ ...pending, compared: current.stamp }).entries[0];
  expect(updated.versions.map((v) => v.text)).toEqual(["重试正文", a.text, b.text]);
  expect(() => B.propose({ ...proposal, text: "测试" })).toThrow();
});
it("checks dependencies without sharing them or invalidating lessons for extra citations", () => {
  const qa = role(),
    common = add("保持原文");
  const lesson = add("回归", qa.id, false, common);
  const g = grant(share([lesson], qa));
  const next = store
    .change({
      type: "save",
      base: common,
      title: "保持原文",
      text: "保持原文正文",
      role: null,
      portable: false,
      source: { kind: "task", group: randomUUID() }
    })
    .entries.find((r) => r.role === null)!;
  expect(next.stamp).not.toBe(common.stamp);
  expect(next.versions).toHaveLength(1);
  expect(JSON.stringify(g.catalog())).not.toContain("保持原文");
  const changed = store.change({ type: "toggle", base: next, active: false });
  expect(changed.entries.find((e) => e.id === lesson.id)?.stale).toBe(true);
  expect(() => g.catalog()).toThrow();
});
it("does not release a ticket to another thread, even on the same connection", () => {
  const inbox = new AccessInbox(() => ({ windowId: 1, valid: () => true, changed: vi.fn() }));
  const owner = "a".repeat(64);
  const origin = { threadId: randomUUID(), turnId: randomUUID(), callId: "test" };
  const other = { ...origin, threadId: randomUUID() };
  const { ticket } = inbox.dispatch("request", { role: "QA", goal: "review" }, owner, origin);
  expect(inbox.dispatch("request", { role: "QA", goal: "review" }, owner, other).ticket).not.toBe(ticket);
  inbox.approve(1, ticket!, "secret", () => true);
  expect(inbox.dispatch("wait", { ticket }, owner)).toEqual({ state: "unavailable" });
  expect(inbox.dispatch("wait", { ticket }, owner, other)).toEqual({ state: "unavailable" });
  expect(inbox.dispatch("wait", { ticket }, owner, { ...origin, turnId: randomUUID() })).toEqual({
    state: "approved",
    task: "secret"
  });
});
it("pauses the disputed version and direct lessons only for explicit counterevidence on an approved ref", () => {
  const qa = role();
  const rule = add("后台更新"),
    lesson = add("启动回归", qa.id, false, rule),
    unrelated = add("其他");
  const reviewer = grant(share([rule], qa, true)),
    worker = grant(share([lesson], qa));
  const proposal = {
    title: "后台更新",
    text: "启动时重试一次",
    scope: "project",
    ref: "m1",
    counterEvidence: "复现步骤 A"
  };
  reviewer.catalog();
  worker.catalog();
  expect(() => reviewer.propose({ ...proposal, ref: "m2" })).toThrow();
  expect(() => reviewer.propose({ ...proposal, ref: undefined })).toThrow();
  expect(() => reviewer.propose({ ...proposal, text: latest(rule).text })).toThrow();
  reviewer.propose(proposal);
  const book = store.list();
  expect(rankedMemories(book, qa.id, "")).toEqual([unrelated]);
  expect(book.entries.find((x) => x.id === rule.id)?.versions).toEqual(rule.versions);
  expect(() => reviewer.catalog()).toThrow();
  expect(() => worker.catalog()).toThrow();
  store.change({ type: "dismiss", draft: book.suggestions[0] });
  expect(worker.catalog().entries).toHaveLength(1);
  reviewer.propose(proposal);
  const result = store.change({
    type: "save",
    base: rule,
    draft: store.list().suggestions[0],
    role: null,
    portable: false,
    title: proposal.title,
    text: proposal.text
  });
  expect(result.suggestions).toHaveLength(0);
  expect(result.entries.find((x) => x.id === lesson.id)?.stale).toBe(true);
  expect(result.entries.find((x) => x.id === rule.id)?.versions.at(-1)?.sources[0].quote).toBe(
    proposal.counterEvidence
  );
  expect(() => worker.catalog()).toThrow();
  expect(() => reviewer.catalog()).toThrow();
});

it("rejects copied grants, gives no access to unselected data, and refuses to resurrect forgotten content", () => {
  const qa = role(),
    target = add("Keep", qa.id);
  const g = share([target], qa, true);
  const copy = path.join(dir, "other", "paper");
  cpSync(root, copy, { recursive: true });
  const second = new RoleMemory(copy, local);
  expect(() => second.resolve(g)).toThrow();
  const first = grant(g);
  first.catalog();
  store.change({ type: "forget", base: target });
  expect(() => first.catalog()).toThrow();
  expect(() => first.propose({ scope: "role", ref: "m1", title: "Keep", text: "revive" })).toThrow();
});
