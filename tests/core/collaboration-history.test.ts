import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import { NoteHistory, activity, fileIdentity } from "../../apps/desktop/src/main/collaboration/history";
import { revertHunk } from "../../apps/desktop/src/main/collaboration/partial-restore";
import { NoteReview } from "../../apps/desktop/src/main/collaboration/review";

const share = { scope: "workspace" as const, ids: ["素材/a.md", "b.markdown"], folder: "", goal: "梳理调研结论" };
const first = share.ids[0];
const [intro, tail] = ["首段建议先走访", "结尾请勿删改"];
const separator = "\n\n" + "这部分保留不变，作为两个不同修改之间的分隔。".repeat(8) + "\n\n";
const oldText = intro + separator + tail;
const newText = oldText.replace("走访", "访谈").replace("删改", "改写");
const at = { fromA: 0, fromB: 0 };

describe("Workspace task history", () => {
  let root: string, workspace: string, history: NoteHistory;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "zhiyuan-history-"));
    workspace = path.join(root, "工作区");
    mkdirSync(workspace);
    history = new NoteHistory(workspace);
  });
  afterEach(() => rmSync(root, { force: true, recursive: true }));
  const add = (task: ReturnType<typeof activity>, file: string, before: string | null, after: string | null) => {
    history
      .begin(task, {
        file,
        before,
        after,
        reason: "",
        action: before === null ? "create" : after === null ? "undo" : "edit"
      })
      .commit(null);
  };
  it("creates no files on read, keeps task-level net changes, and deduplicates content across files", () => {
    expect(history.list().items).toEqual([]);
    expect(readdirSync(workspace)).toEqual([]);
    const task = activity(share);
    add(task, first, "初稿", "二稿");
    add(task, "总结.md", null, "定稿");
    add(task, first, "二稿", "定稿");
    const rows = history.list().items;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ file: first, goal: share.goal, added: false, removed: false, sourceCount: 2 });
    expect(rows[1]).toMatchObject({ file: "总结.md", added: true, groupId: rows[0].groupId });
    expect(history.get(rows[0].id)).toMatchObject({ before: "初稿", after: "定稿", sources: share.ids });
    expect(readdirSync(path.join(workspace, ".zhiyuan", "objects"))).toHaveLength(3);
    const meta = readFileSync(path.join(workspace, ".zhiyuan", "tasks", task.groupId + ".json"), "utf8");
    expect(meta).not.toContain("定稿");
    expect(meta).not.toContain(workspace);
  });
  it("keeps history with the folder and records a restore without rewriting the original task", () => {
    add(activity(share), first, oldText, newText);
    const original = history.list().items[0];
    const moved = path.join(root, "另一层", "工作区 副本");
    cpSync(workspace, moved, { recursive: true });
    rmSync(workspace, { recursive: true });
    history = new NoteHistory(moved);
    const req = { id: original.id, head: original.id, side: "before" as const };
    const { task, expected, next, file } = history.restore(req);
    expect(next).toBe(oldText);
    expect(expected).toBe(newText);
    history.begin(task, { file, before: expected, after: next, reason: "", action: "restore" }).commit(null);
    expect(history.list().items).toHaveLength(2);
    expect(task.groupId).not.toBe(original.groupId);
    expect(() => history.restore(req)).toThrow("Version changed");
    const head = history.get(original.id).head;
    expect(history.restore({ ...req, head, side: "after" })).toMatchObject({ next: newText, expected: oldText });
    expect(history.get(original.id).before).toBe(oldText);
  });
  it("keeps interleaved batches together across history pages and searches by any file", () => {
    const multi = activity(share);
    add(multi, first, "原文", "修订");
    for (let i = 0; i < 51; i++) add(activity(share), i + ".md", null, "正文");
    add(multi, "最后.md", null, "最后");
    const page = history.list();
    expect(page.items).toHaveLength(51);
    expect(page.items.filter((row) => row.groupId === multi.groupId)).toHaveLength(2);
    const rest = history.list(page.next!);
    expect(rest.items).toHaveLength(2);
    expect(rest.next).toBeNull();
    expect(history.list(undefined, "最后.md").items.map((row) => row.file)).toEqual(["最后.md", first]);
    expect(history.list(undefined, "0.md").items.length).toBeGreaterThan(1);
  });
  it("does not count a text-only conversation as a file change", () => {
    const task = activity(share);
    for (const text of ["开头", "结论"])
      history.begin(task, { file: "", before: null, after: text, reason: "", action: "reply" }).commit(null);
    const { items } = history.list();
    expect(items).toHaveLength(0);
    add(task, first, oldText, newText);
    const answer = history.list().items.find((row) => row.action === "reply")!;
    expect(history.get(answer.id).after).toBe("开头\n\n结论");
  });
  it("does not remove newer work when undoing an earlier file creation", () => {
    add(activity(share), first, null, "初稿");
    const created = history.list().items[0];
    const second = new NoteHistory(workspace);
    second
      .begin(activity(share), { file: first, before: "初稿", after: "后来的改动", reason: "", action: "edit" })
      .commit(null);
    const head = history.get(created.id).head;
    expect(head).not.toBe(created.id);
    expect(() => history.restore({ id: created.id, head, side: "before" })).toThrow("Newer changes");
  });
  it("cancels unpublished records and guards new notes that have been replaced", () => {
    const task = activity(share);
    const create = { file: "新建.md", before: null, after: "正文", action: "create" as const, reason: "" };
    history.begin(task, create).cancel();
    expect(history.list().items).toHaveLength(0);
    const file = path.join(workspace, create.file);
    writeFileSync(file, "正文");
    history.begin(task, create).commit(fileIdentity(file));
    history.assertIdentity(create.file, file);
    const id = history.list().items[0].id;
    expect(history.restore({ id, head: id, side: "before" })).toMatchObject({ expected: "正文", next: null });
    rmSync(file);
    writeFileSync(file, "不同内容");
    expect(() => history.assertIdentity(create.file, file)).toThrow("Note replaced");
  });
  it("never reads through a symlinked history folder or silently trusts altered objects", () => {
    const hidden = path.join(workspace, ".zhiyuan");
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, hidden, process.platform === "win32" ? "junction" : "dir");
    expect(() => add(activity(share), first, null, "新内容")).toThrow();
    expect(readdirSync(outside)).toEqual([]);
    rmSync(hidden);
    add(activity(share), first, oldText, newText);
    const id = history.list().items[0].id;
    const dir = path.join(hidden, "objects");
    const [a, b] = readdirSync(dir);
    writeFileSync(path.join(dir, a), readFileSync(path.join(dir, b)));
    expect(() => history.get(id)).toThrow("Damaged snapshot");
  });
  it("preserves a hunk's neighbors and newer unrelated work", () => {
    add(activity(share), first, oldText, newText);
    const id = history.list().items[0].id;
    const live = "后加的前言\n" + newText + "\n后记";
    expect(history.restore({ id, head: id, side: "before", chunk: at }, live)).toMatchObject({
      expected: live,
      next: live.replace("访谈", "走访")
    });
    expect(() => history.restore({ id, head: id, side: "after", chunk: at }, live)).toThrow();
    expect(() => revertHunk(oldText, newText, newText.replace("访谈", "调查"), at)).toThrow();
    expect(() => revertHunk(oldText, newText, newText, { ...at, fromB: 5 })).toThrow();
  });
  it.each([
    ["首行\r\n段落\r\n", "首行\r\n新段落\r\n"],
    ["写作", "写作\n\n新段落"],
    ["写作\n最后", "写作"],
    ["写作\r\n最后", "写作"],
    ["第一行\n保留", "保留"],
    ["第一行", ""],
    ["", "新增"]
  ])("restores an entire hunk including line endings for %j", (before, after) => {
    // Use the same line-aligned positions exposed by the comparison view.
    const left = before.replace(/\r\n/g, "\n"),
      right = after.replace(/\r\n/g, "\n");
    const [chunk] = Chunk.build(Text.of(left.split("\n")), Text.of(right.split("\n")));
    expect(revertHunk(before, after, after, chunk)).toBe(before);
  });
});

describe("Agent deliverables", () => {
  it("supports combinations without exposing unshared content or a direct edit or history API", async () => {
    const create = vi.fn(async () => {}),
      reply = vi.fn();
    const review = new NoteReview(
      { scope: "selection", ids: ["原文.md"], selection: { from: 3, text: "选区" }, folder: "" },
      vi.fn(),
      create,
      reply
    );
    review.add("原文.md", "秘密\n选区\n秘密");
    expect(review.call("reply", { text: "文字总结" })).toMatchObject({ state: "received" });
    expect(reply).toHaveBeenCalledWith("文字总结", "");
    await review.call("create", { name: "副本.md", ref: "n1", version: 1 });
    expect(create).toHaveBeenCalledWith("副本.md", "选区", "");
    expect(review.preview(2)).toMatchObject({ before: "选区", after: "选区", pending: [] });
    expect(review.call("read", { ref: "n2" })).toMatchObject({ text: "选区" });
    expect(() => review.call("create", { name: "副本.md", text: "冲突" })).toThrow();
    expect(() => review.call("create", { name: "../越界.md", text: "越界" })).toThrow();
    expect(() => review.call("history", {})).toThrow();
    expect(() => review.call("restore", {})).toThrow();
    expect(() => review.call("decide", {})).toThrow();
    review.close();
    expect(() => review.call("status", {})).toThrow();
  });
  it("can propose content for an empty note while refusing an empty passage selector", async () => {
    const review = new NoteReview(share, vi.fn());
    review.add(first, "");
    const args = { ref: "n1", version: 1, text: "# 新内容" };
    expect(() => review.call("edit", { ...args, original: "" })).toThrow();
    review.call("edit", args);
    expect(review.preview(1)).toMatchObject({ before: "", after: args.text });
    expect(() => review.call("edit", { ...args, text: "另一份" })).toThrow("Overlapping");
    const save = vi.fn(async () => {});
    await review.decide({ task: review.task, id: 1, decision: "accept", batch: [1] }, save);
    expect(save).toHaveBeenCalledWith(first, "", args.text);
    review.close();
  });
  it("allows full text revisions but only saves a reviewed batch with the user's final text", async () => {
    const review = new NoteReview(share, vi.fn());
    review.add(first, oldText);
    review.call("edit", { ref: "n1", version: 1, text: newText });
    expect(review.preview(1)).toMatchObject({ before: oldText, after: newText });
    const persist = vi.fn(async () => {});
    const action = { task: review.task, id: 1, decision: "accept" as const };
    await expect(review.decide({ ...action, batch: [] }, persist)).rejects.toThrow();
    expect(persist).not.toHaveBeenCalled();
    await review.decide({ ...action, batch: [1], replacement: newText.replace("访谈", "走访") }, persist);
    expect(persist).toHaveBeenCalledWith(first, oldText, newText.replace("访谈", "走访"));
    review.close();
  });
});
