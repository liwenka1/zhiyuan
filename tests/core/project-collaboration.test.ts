import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  realpathSync,
  unlinkSync,
  mkdirSync,
  existsSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { ShareNotes } from "@shared/collaboration";
import {
  ProjectEvidence,
  reversePatch,
  eligible,
  type Patch
} from "../../apps/desktop/src/main/collaboration/project-evidence";
import { NoteHistory } from "../../apps/desktop/src/main/collaboration/history";
import { NoteReview, validateScope } from "../../apps/desktop/src/main/collaboration/review";
import { Conversations } from "../../apps/desktop/src/main/collaboration/conversations";
import { RoleMemory, GrantedMemory } from "../../apps/desktop/src/main/collaboration/role-memory";
import { SharedResources } from "../../apps/desktop/src/main/collaboration/resources";
import { TurnTracker } from "../../apps/desktop/src/main/collaboration/turn-tracker";
import {
  type Request,
  type Turn,
  type TurnKey,
  type Item,
  type withClient,
  snapshot,
  lookup,
  userText,
  redact
} from "../../apps/desktop/src/main/collaboration/codex-client";

let dir: string, root: string, store: Conversations, history: NoteHistory;
const file = "源 码.ts";
const share: ShareNotes = { scope: "project", folder: "", ids: [file], includeNewFiles: true, saveConversation: true };
const patch: Patch = { path: file, kind: { type: "update" }, diff: "@@ -1,2 +1,2 @@\n start\n-one\n+two\n" };
const put = (name: string, text: string) => writeFileSync(path.join(root, name), text);
const original = "start\none\nmid\nend\n";
const next = original.replace("one", "two");
const yes = () => true;
const capture = () => ProjectEvidence.capture(root, share.ids, true, yes);
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "project-flow-")));
  root = path.join(dir, "repo");
  mkdirSync(root);
  put(file, original);
  store = new Conversations(path.join(dir, "local"), root);
  history = new NoteHistory(root);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
it("accepts an empty project with new text files enabled but no arbitrary paths or Markdown write permissions", () => {
  expect(() => validateScope({ ...share, ids: [] })).not.toThrow();
  for (const id of [
    "../a.ts",
    "/a.ts",
    ".env.ts",
    "hello/.git/a.ts",
    "a.js/x/../c.ts",
    "a.png",
    "assets/node_modules/a.ts",
    "test\\a.ts"
  ])
    expect(eligible(id)).toBe(false);
  const review = new NoteReview(share, vi.fn());
  expect(review.call("catalog", {})).toMatchObject({ scope: "project", items: [{ file }] });
  for (const op of ["edit", "create", "read"]) expect(() => review.call(op, {})).toThrow();
});
it("verifies multiple hunks and preserves line endings without fuzzy matching", () => {
  expect(reversePatch("x\nb\nc\nz\n", "@@ -1 +1 @@\n-a\n+x\n@@ -4 +4 @@\n-d\n+z\n")).toBe("a\nb\nc\nd\n");
  expect(reversePatch("A\r\n", "@@ -1 +1 @@\n-a\r\n+A\r\n")).toBe("a\r\n");
  expect(reversePatch("B", "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+B\n\\ No newline at end of file\n")).toBe(
    "a"
  );
  expect(reversePatch("x\n", "@@ -0,0 +1 @@\n+x\n")).toBe("");
  expect(() => reversePatch(next, patch.diff.replace("+two", "+bad"))).toThrow();
  expect(() => reversePatch(next, patch.diff.replace("1,2", "1,4"))).toThrow();
});
it("rejects mixed human edits, concurrent turns, symlinks, ambiguous moves and unauthorised files", async () => {
  const first = await capture(),
    second = await capture();
  put(file, next);
  expect((await first.verify([patch], yes)).changes[0]).toMatchObject({ file, before: original, after: next });
  put(file, next + "outside\n");
  expect((await second.verify([patch], yes)).omitted).toBe(1);
  expect(
    (
      await first.verify(
        [
          { ...patch, kind: { type: "update", move_path: "x.ts" } },
          { ...patch, path: "../leak.ts" }
        ],
        yes
      )
    ).omitted
  ).toBe(2);
  const safe = await ProjectEvidence.capture(root, [], false, yes);
  expect((await safe.verify([patch], yes)).changes).toEqual([]);
  unlinkSync(path.join(root, file));
  symlinkSync(path.join(dir, "other.ts"), path.join(root, file));
  expect((await second.verify([patch], yes)).omitted).toBe(1);
});
it("proves additions and removals and skips net zero changes", async () => {
  const evidence = await capture();
  await new Promise((r) => setTimeout(r, 8));
  put("new.ts", "new\n");
  unlinkSync(path.join(root, file));
  const result = await evidence.verify(
    [
      { path: file, kind: { type: "delete" }, diff: original },
      { path: "new.ts", kind: { type: "add" }, diff: "new\n" }
    ],
    yes
  );
  expect(result.changes).toMatchObject([
    { file, before: original, after: null },
    { file: "new.ts", before: null, after: "new\n" }
  ]);
  put(file, original);
  const undo = { ...patch, diff: patch.diff.replace("-one\n+two", "-two\n+one") };
  expect(await evidence.verify([patch, undo], yes)).toEqual({ changes: [], omitted: 0 });
});
function mockClient(ref: TurnKey, turns: Turn[]) {
  const log: { method: string; params: Record<string, unknown> }[] = [];
  const invoke = async (method: string, params: Record<string, unknown>) => {
    log.push({ method, params });
    if (method === "thread/turns/list")
      return { data: params.threadId === ref.threadId ? turns : turns.filter((t) => t.id === ref.turnId) };
    if (method === "thread/read") return { thread: { id: ref.threadId, cwd: root } };
    return { thread: { id: randomUUID() } };
  };
  return { log, client: (async (fn) => fn(invoke as Request)) as typeof withClient };
}
function turn(id: string, items: Item[]): Turn {
  return { id, items, status: "completed", completedAt: 1 };
}
const user = (text: string): Item => ({ type: "userMessage", content: [{ type: "text", text }] });
const message = (text: string): Item => ({ type: "agentMessage", text });
const call = (task: string): Item => ({
  type: "mcpToolCall",
  status: "completed",
  id: "call",
  server: "zhiyuan_notes",
  tool: "zhiyuan_catalog",
  arguments: { task }
});
const changed: Item = { type: "fileChange", status: "completed", changes: [patch] };
const ref = () => ({ threadId: randomUUID(), turnId: randomUUID(), callId: "call" });
function setup() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const key = ref(),
    review = new NoteReview(share, vi.fn());
  const turns = [
    turn(randomUUID(), [message("later")]),
    turn(key.turnId, [user("work"), call(review.task), changed, message("done")]),
    turn(randomUUID(), [user("previous " + review.task)])
  ];
  const { log, client } = mockClient(key, turns);
  const tracker = new TurnTracker(root, share, review, store, yes, vi.fn(), client);
  return { key, review, tracker, turns, log, client };
}
const flush = async () => {
  await vi.advanceTimersByTimeAsync(1050);
  await vi.waitFor(() => expect(history.list().items.length).toBe(1));
};
it("binds repeated calls to a single completed turn, saves only its prefix, and does not touch credentials", async () => {
  const { tracker, key, review, client, log } = setup();
  await tracker.dispatch("catalog", {}, key);
  await tracker.dispatch("catalog", {}, key);
  put(file, next);
  await flush();
  const row = history.list().items[0];
  expect(row.origin).toBe("codex");
  expect(history.get(row.id)).toMatchObject({ before: original, after: next });
  expect(JSON.stringify(await store.read(row.groupId))).not.toContain(review.task);
  expect(await store.list("previous")).toHaveLength(1);
  expect(await store.list("later")).toHaveLength(0);
  expect(readFileSync(path.join(root, ".zhiyuan/tasks", row.groupId + ".json"), "utf8")).not.toContain("previous");
  const open = vi.fn(async () => {});
  await store.act(row.groupId, "fork", open, yes, client);
  expect(log.at(-2)).toMatchObject({ method: "thread/fork", params: { lastTurnId: key.turnId } });
  expect(log.at(-1)).toMatchObject({ method: "thread/turns/list", params: { limit: 1 } });
  await store.act(row.groupId, "snapshot", open, yes, client);
  expect(log.at(-1)).toMatchObject({ method: "thread/inject_items" });
  expect(open).toHaveBeenCalledTimes(2);
  expect(log.some((c) => c.method === "turn/start")).toBe(false);
  expect((await store.act(row.groupId, "star", open, yes, client)).starred).toBe(true);
  await store.act(row.groupId, "forget", open, yes, client);
  expect(await store.list("")).toEqual([]);
  await expect(store.act(row.groupId, "snapshot", open, yes, client)).rejects.toThrow();
  expect(readFileSync(path.join(root, file), "utf8")).toBe(next);
  tracker.close();
});
it("keeps a discussion searchable only in local snapshots and makes no workspace task", async () => {
  const { tracker, key, review, turns } = setup();
  turns[1].items = [user("why"), call(review.task), message("response")];
  await tracker.dispatch("catalog", {}, key);
  await vi.advanceTimersByTimeAsync(1050);
  await vi.waitFor(() => expect(review.tracking).toBe("unchanged"));
  expect(history.list().items).toHaveLength(0);
  expect(await store.list("why")).toHaveLength(1);
  expect(existsSync(path.join(root, ".zhiyuan"))).toBe(false);
  tracker.close();
});
it("ignores calls from another authorization and abandons pending reads on revocation", async () => {
  const { tracker, key, turns } = setup();
  turns[1].items = [call("wrong"), changed];
  await tracker.dispatch("catalog", {}, key);
  put(file, next);
  await vi.advanceTimersByTimeAsync(1100);
  tracker.close();
  expect(history.list().items).toHaveLength(0);
  expect(await store.list("")).toHaveLength(0);
});
it("distinguishes a missing thread from confirmed deletion and retains the saved context", async () => {
  const id = randomUUID(),
    key = ref();
  await store.save({
    ...key,
    groupId: id,
    snapshot: "saved",
    title: "a",
    starred: false,
    created: 1,
    messages: [{ role: "user", text: "hello", target: true }]
  });
  const missing: typeof withClient = async () => {
    throw Error("missing");
  };
  const deleted: typeof withClient = async (_, notify) => {
    notify?.(key.threadId);
    throw Error("missing");
  };
  expect((await store.act(id, "check", vi.fn(), yes, missing)).status).toBe("unknown");
  expect(await store.act(id, "check", vi.fn(), yes, deleted)).toMatchObject({
    status: "deleted",
    messages: [{ text: "hello" }]
  });
  await expect(store.act("../outside", "open", vi.fn(), yes, missing)).rejects.toThrow();
  expect(redact("sk-123456789012345678")).not.toContain("123456");
});
it("does not conflate an unsuccessful or unidentified call with a completed turn", async () => {
  const { tracker, key, review } = setup();
  for (let i = 0; i < 12; i++) await expect(tracker.dispatch("read", {}, ref())).rejects.toThrow();
  await tracker.dispatch("catalog", {}, undefined);
  expect(review.tracking).toBe("unavailable");
  expect(await store.list("")).toEqual([]);
  await tracker.dispatch("catalog", {}, key);
  put(file, next);
  await flush();
  tracker.close();
});
it("handles multiple pages, scrubs the generated handoff and never includes tools or later turns", async () => {
  const k = ref();
  const prompt = "$zhiyuan-notes 纸鸢协作任务 " + "e".repeat(48) + "\n请使用工具\n\n核对变更\n附加条件";
  const request = vi.fn(async (method: string, p: Record<string, unknown>) => {
    if (method === "thread/read") return { thread: { id: k.threadId, cwd: root } };
    if (!p.cursor) return { data: [turn(randomUUID(), [message("later")])], nextCursor: "a" };
    if (p.cursor === "a")
      return { data: [turn(k.turnId, [user(prompt), call("key"), message("done")])], nextCursor: "b" };
    return { data: [turn(randomUUID(), [user("first message"), message("api_key=secret123")])] };
  }) as Request;
  const found = await lookup(request, k);
  const data = await snapshot(request, found!);
  expect(data.partial).toBe(true);
  expect(data.messages.map((m) => m.text)).toEqual([
    "first message",
    "api_key=[redacted]",
    "核对变更\n附加条件",
    "done"
  ]);
  expect(data.messages.map((m) => m.target)).toEqual([false, false, true, true]);
  expect(userText("other text\n" + prompt)).toEqual("other text\n" + prompt);
  expect(redact('password="a b c"')).toBe("password=[redacted]");
});
it("does not save conversation text without consent and rejects incomplete or interrupted work", async () => {
  const k = ref(),
    opts = { ...share, saveConversation: false },
    review = new NoteReview(opts, vi.fn());
  const t = turn(k.turnId, [user("private instruction"), call(review.task), changed, message("private response")]);
  const { client } = mockClient(k, [t]);
  const tracker = new TurnTracker(root, opts, review, store, yes, vi.fn(), client);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  t.status = "inProgress";
  await tracker.dispatch("catalog", {}, k);
  put(file, next);
  await vi.advanceTimersByTimeAsync(1100);
  expect(history.list().items).toHaveLength(0);
  t.status = "completed";
  await vi.advanceTimersByTimeAsync(2050);
  await vi.waitFor(() => expect(history.list().items).toHaveLength(1));
  const fileKey = history.list().items[0].groupId;
  expect(JSON.stringify(await store.read(fileKey))).not.toContain("private");
  expect(await store.list("")).toEqual([]);
  const k2 = { ...k, turnId: randomUUID() };
  t.id = k2.turnId;
  t.status = "interrupted";
  await tracker.dispatch("catalog", {}, k2);
  await vi.advanceTimersByTimeAsync(1050);
  expect(review.tracking).toBe("incomplete");
  expect(history.list().items).toHaveLength(1);
  tracker.close();
});
it("a concurrent deletion signal cannot resurrect a forgotten local snapshot", async () => {
  const id = randomUUID(),
    key = ref();
  const record = {
    ...key,
    groupId: id,
    snapshot: "saved" as const,
    title: "scope",
    starred: true,
    created: 1,
    messages: [{ role: "user" as const, text: "hello", target: true }]
  };
  await expect(store.save(record, () => false)).rejects.toThrow();
  await expect(store.read(id)).rejects.toThrow();
  await store.save(record);
  expect(await store.list("")).toHaveLength(1);
  const otherWindow = new Conversations(path.join(dir, "local"), root);
  const client: typeof withClient = async (_, deleted) => {
    await otherWindow.act(id, "forget", vi.fn(), yes);
    deleted?.(key.threadId);
    throw Error("deleted");
  };
  expect(await store.act(id, "check", vi.fn(), yes, client)).toMatchObject({
    status: "deleted",
    messages: [],
    starred: false
  });
  expect(await store.list("")).toHaveLength(0);
  expect((await store.read(id)).title).toBe("");
});
it("keeps multiple verified local commits together and ignores commits to unrelated paths", async () => {
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@localhost",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args
      ],
      { cwd: root, encoding: "utf8" }
    ).trim();
  git("init", "-q");
  git("add", file);
  git("commit", "-qm", "base");
  const { tracker, key, turns } = setup();
  await tracker.dispatch("catalog", {}, key);
  const expected: string[] = [];
  for (const [name, content] of [
    [file, "interim\n"],
    ["unrelated.ts", "outside\n"],
    [file, next]
  ]) {
    put(name, content);
    git("add", name);
    const out = git("commit", "-m", "info");
    if (name === file) expected.push(git("rev-parse", "HEAD"));
    turns[1].items.push({
      type: "commandExecution",
      status: "completed",
      command: "/bin/zsh -lc 'git commit -m info'",
      aggregatedOutput: out
    });
  }
  await vi.advanceTimersByTimeAsync(1050);
  await vi.waitFor(() => expect(history.list().items).toHaveLength(1), { timeout: 5000 });
  expect(history.list().items[0].commits).toEqual(expected);
  expect(history.list(undefined, expected[0].slice(0, 8)).items).toHaveLength(1);
  tracker.close();
});
it("refuses to open a fork if the new thread also contains a later turn", async () => {
  const id = randomUUID(),
    key = ref();
  await store.save({ ...key, groupId: id, snapshot: "disabled", title: "", messages: [], created: 1, starred: false });
  const { client } = mockClient(key, [turn(key.turnId, [])]);
  const incompatible: typeof withClient = async (fn) =>
    client((request) => {
      const check: Request = async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "thread/turns/list" && params.threadId !== key.threadId)
          return { data: [turn(randomUUID(), [])] } as T;
        return request<T>(method, params);
      };
      return fn(check);
    });
  const open = vi.fn();
  await expect(store.act(id, "fork", open, yes, incompatible)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});
it("does not leave even a private conversation link for read-only project turns without opt-in", async () => {
  const key = ref(),
    options = { ...share, saveConversation: false };
  const review = new NoteReview(options, vi.fn());
  const { client } = mockClient(key, [turn(key.turnId, [user("question"), call(review.task), message("answer")])]);
  const tracker = new TurnTracker(root, options, review, store, yes, vi.fn(), client);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await tracker.dispatch("catalog", {}, key);
  await vi.advanceTimersByTimeAsync(1050);
  await vi.waitFor(() => expect(review.tracking).toBe("unchanged"));
  expect(existsSync(path.join(dir, "local"))).toBe(false);
  expect(existsSync(path.join(root, ".zhiyuan"))).toBe(false);
  tracker.close();
});

it("keeps a valid grant usable when an ephemeral turn cannot be looked up", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const missing: typeof withClient = async () => {
    throw new Error("no persisted session");
  };
  const settings: ShareNotes = { ...share, readOnly: true };
  const key = ref(),
    review = new NoteReview(settings, vi.fn());
  let enabled = true;
  const tracker = new TurnTracker(root, settings, review, store, () => enabled, vi.fn(), missing);
  await tracker.dispatch("catalog", {}, key);
  await vi.advanceTimersByTimeAsync(15000);
  expect(review.tracking).toBe("unavailable");
  await expect(tracker.dispatch("reply", { text: "answer" }, { ...key, callId: "later" })).resolves.toMatchObject({
    state: "received"
  });
  await expect(tracker.dispatch("create", { name: "blocked.md", text: "forbidden" }, key)).rejects.toThrow();
  expect(history.list().items).toEqual([]);
  expect(await store.list("")).toEqual([]);
  enabled = false;
  await expect(tracker.dispatch("catalog", {}, key)).rejects.toThrow();
  tracker.close();
});

it("keeps only the delivered ID and revision in a local turn, never the memory text in the workspace", async () => {
  const local = path.join(dir, "local");
  mkdirSync(local);
  const roles = new RoleMemory(root, local);
  const statement = roles.change({
    type: "save",
    portable: false,
    role: null,
    title: "Private policy",
    text: "No text in workspace"
  }).entries[0];
  const memory = { entries: [{ id: statement.id, stamp: statement.stamp }], suggestions: false };
  const opts = { ...share, requestId: "e".repeat(48), memory };
  const resources = new SharedResources(root, opts, async () => undefined, yes);
  resources.memory = new GrantedMemory(roles, memory, vi.fn());
  const review = new NoteReview(opts, vi.fn(), undefined, undefined, randomUUID(), "test", resources);
  const key = ref();
  const { client } = mockClient(key, [turn(key.turnId, [call(review.task), changed])]);
  const tracker = new TurnTracker(root, opts, review, store, yes, vi.fn(), client);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await tracker.dispatch("catalog", {}, key);
  put(file, next);
  await flush();
  const row = history.list().items[0];
  const localTurn = await store.read(row.groupId);
  expect(localTurn.memory?.entries).toEqual([{ id: statement.id, version: 1 }]);
  expect(JSON.stringify(localTurn)).not.toContain("Private policy");
  const shared = readFileSync(path.join(root, ".zhiyuan/tasks", row.groupId + ".json"), "utf8");
  expect(shared).not.toContain(statement.id);
  expect(shared).not.toContain("Private policy");
  await store.act(row.groupId, "forget", vi.fn(), yes, client);
  expect((await store.read(row.groupId)).memory).toBeUndefined();
  tracker.close();
});
