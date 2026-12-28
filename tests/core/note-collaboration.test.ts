import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { connect } from "node:net";
import type { ReviewAction, ShareNotes } from "@shared/collaboration";
import type { NoteReview as Review, Persist } from "../../apps/desktop/src/main/collaboration/review";

describe("Markdown collaboration", () => {
  let NoteReview: typeof import("../../apps/desktop/src/main/collaboration/review").NoteReview;
  let validateScope: typeof import("../../apps/desktop/src/main/collaboration/review").validateScope;
  const notebook: ShareNotes = { scope: "folder", folder: "资料", ids: ["资料/a.md", "资料/子/b.markdown"] };
  const active: Review[] = [];
  beforeAll(async () => {
    ({ NoteReview, validateScope } = await import("../../apps/desktop/src/main/collaboration/review"));
  });
  afterEach(() => {
    active.splice(0).forEach((task) => task.close());
    vi.restoreAllMocks();
  });
  function setup(content = "第一行\n独立段落\n保留原文", share = notebook) {
    validateScope(share);
    const review = new NoteReview(share, vi.fn());
    active.push(review);
    review.add(share.ids[0], content);
    if (share.ids.length > 1) review.add(share.ids[1], "<!-- rss-link: https://example.org/post -->\n# 内容\n\n第一行");
    const disk = new Map<string, string>([[share.ids[0], content]]);
    const write: Persist = async (file, expected, next) => {
      if ((disk.get(file) ?? null) !== expected) throw new Error("conflict");
      if (next === null) disk.delete(file);
      else disk.set(file, next);
    };
    const act = (id: number, decision: ReviewAction["decision"] = "accept") =>
      review.decide(
        { task: review.task, id, decision, batch: decision === "undo" ? undefined : review.preview(id).pending },
        write
      );
    const call = (method: string, args: Record<string, unknown> = {}) => review.call(method, args);
    const change = (original: string, text: string) =>
      call("edit", { ref: "n1", version: 1, original, text, reason: "校对" });
    return { review, call, disk, change, act };
  }

  it.each([
    "资料/../a.md",
    "资料/./note.md",
    "资料/.hidden/x.md",
    "资料//x.md",
    "资料/node_modules/a.md",
    "资料/a.js",
    "资料/notes.pdf",
    "资料2/x.md",
    "/资料/a.md",
    "资料/a.md\0"
  ])("refuses %s", (file) => {
    expect(() => validateScope({ ...notebook, ids: [file] })).toThrow();
  });
  it("requires the exact scope and one nonempty selection", () => {
    expect(() => validateScope({ ...notebook, scope: "selection" })).toThrow();
    expect(() => validateScope({ ...notebook, scope: "note", ids: [notebook.ids[1]] })).toThrow();
    expect(() => validateScope({ ...notebook, scope: "workspace" })).toThrow();
    expect(() => validateScope({ ...notebook, ids: [notebook.ids[0], notebook.ids[0]] })).toThrow();
    expect(() => validateScope({ ...notebook, selection: { from: 0, text: "x" } })).toThrow();
  });
  it("cannot escape an excerpt, preserves CRLF and hidden repeated words even when editing", async () => {
    const raw = "隐私\r\n第一行\r\n独立段落\r\n隐私独立段落";
    const { disk, act, call, change } = setup(raw, {
      scope: "selection",
      folder: "资料",
      ids: [notebook.ids[0]],
      selection: { from: 3, text: "第一行\n独立段落" }
    });
    expect(call("search", { query: "隐私" })).toEqual({ items: [], next: null });
    expect(call("read", { ref: "n1" })).toMatchObject({ text: "第一行\n独立段落" });
    expect(() => change("隐私", "改写")).toThrow();
    change("独立段落", "A\nB");
    await act(1);
    expect(disk.get(notebook.ids[0])).toBe("隐私\r\n第一行\r\nA\r\nB\r\n隐私独立段落");
    expect(call("read", { ref: "n1" })).toMatchObject({ text: "第一行\nA\nB", version: 2 });
    await act(1, "undo");
    expect(disk.get(notebook.ids[0])).toBe(raw);
  });
  it("keeps the current note excerpt isolated while allowing separate read-only sources", async () => {
    const { review, call, act, disk } = setup("隐私\n选区\n其余文字", {
      scope: "selection",
      folder: "资料",
      ids: [notebook.ids[0]],
      selection: { from: 3, text: "选区" },
      references: ["另一个目录/参考.md"]
    });
    review.add("另一个目录/参考.md", "第一行\n材料");
    expect(call("catalog")).toMatchObject({ activeFile: notebook.ids[0], count: 2 });
    expect(call("read", { ref: "n1" })).toMatchObject({ text: "选区" });
    expect(call("read", { ref: "n2" })).toMatchObject({ text: "第一行\n材料" });
    expect(() => call("edit", { ref: "n2", version: 1, original: "材料", text: "新内容", reason: "引用" })).toThrow(
      "read-only"
    );
    call("edit", {
      ref: "n1",
      version: 1,
      original: "选区",
      text: "已修改",
      reason: "依据材料",
      sources: [{ ref: "n2", version: 1, line: 2 }]
    });
    await act(1);
    expect(disk.get(notebook.ids[0])).toBe("隐私\n已修改\n其余文字");
    expect(() => validateScope({ ...notebook, references: ["../参考.md"] })).toThrow();
    expect(() => validateScope({ scope: "note", folder: "", ids: ["a.md"], references: ["a.md"] })).toThrow();
  });
  it("returns bounded source lines and correct reference graph without opening target paths", () => {
    const { review, call } = setup(
      "<!-- web-url: https://example.org/ref -->\n# 一\n\n[笔记](子/b.markdown)\n[未授权](../another.md)\n\n~~~\n[代码](code.md)\n~~~"
    );
    expect(call("catalog")).toMatchObject({
      count: 2,
      items: [{ source: { kind: "web" } }, { source: { kind: "rss" } }]
    });
    expect(call("inspect", { ref: "n1" })).toMatchObject({
      links: [{ target: null }, { target: "n2" }],
      outline: [{ title: "# 一", line: 2 }]
    });
    expect(call("inspect", { ref: "n2" })).toMatchObject({ backlinks: [{ ref: "n1" }] });
    expect(call("search", { query: "一" })).toMatchObject({
      items: [
        { ref: "n1", line: 2 },
        { ref: "n2", line: 4 }
      ]
    });
    review.add("资料/c.md", "<!-- rss-link: https://example.org/post -->\n# 内容\n\n第一行   \n");
    expect(call("inspect", { ref: "n2" })).toMatchObject({ duplicates: [{ ref: "n3" }] });
    expect(() => call("read", { ref: "../another.md" })).toThrow();
  });
  it("follows reference-style Markdown links but skips unused definitions and code blocks", () => {
    const { call } = setup("[材料][source]\n\n[source]: 子/b.markdown\n[unused]: 未引用.md");
    expect(call("inspect", { ref: "n1" })).toMatchObject({ links: [{ target: "n2" }] });
  });
  it("does not move an old suggestion to a new occurrence of the same words", async () => {
    const { review, act, change } = setup();
    change("第一行", "改成标题");
    expect(() => change("第一行\n独立段落", "独立段落\n第一行")).toThrow("Overlapping");
    await act(1);
    expect(review.snapshot().proposals[0].state).toBe("accepted");
    await expect(act(1)).rejects.toThrow();
  });
  it("continues through long lines, large catalogs and paged results", () => {
    const { review, call } = setup("x".repeat(17000) + "\n" + "A\n".repeat(34));
    expect(call("read", { ref: "n1" })).toMatchObject({ next: { line: 1, column: 16000 } });
    expect(call("read", { ref: "n1", line: 1, column: 16000, limit: 1 })).toMatchObject({
      text: "x".repeat(1000),
      next: { line: 2, column: 0 }
    });
    expect(call("search", { query: "a" })).toMatchObject({ next: 30 });
    expect(call("search", { query: "a", offset: 30 })).toMatchObject({ next: null });
    for (let i = 0; i < 34; i++) review.add("资料/" + i + ".md", "# note");
    expect(call("catalog")).toMatchObject({ next: 30, count: 36 });
    expect(call("catalog", { offset: 30 })).toMatchObject({ next: null });
  });
  it("checks citations, disambiguates repeated quotes and rejects unexpected operations", () => {
    const { call, change } = setup("一样 一样");
    for (const method of ["write", "accept", "reject", "undo", "decide", "delete", "constructor", "__proto__"])
      expect(() => call(method)).toThrow();
    for (const name of ["a.doc", "./a.md", "../a.md", ".env.md", "../one/evil.md", "one\\two.md", "a.md", "a.md:alt"])
      expect(() => call("draft", { name, text: "draft", reason: "test" })).toThrow();
    for (const citation of [
      { ref: "n2", version: 1, line: 100 },
      { ref: "n2", version: 0, line: 1 },
      { ref: "n1", version: 1 },
      { ref: "n99", version: 1, line: 1 }
    ])
      expect(() => call("draft", { name: "new.md", text: "draft", reason: "test", sources: [citation] })).toThrow();
    expect(() => change("一样", "abc")).toThrow();
    expect(() => change("其他", "abc")).toThrow();
  });
  it("compares and saves one file per task, including disjoint edits, stale previews and undo", async () => {
    const { review, act, disk, call, change } = setup();
    const original = disk.get(notebook.ids[0]);
    change("第一行", "标题");
    expect(() => change("第一行\n独立段落", "合并")).toThrow();
    change("保留原文", "保留出处");
    const preview = review.preview(1);
    expect(preview).toMatchObject({ before: original, after: "标题\n独立段落\n保留出处", pending: [1, 2] });
    await expect(review.decide({ task: review.task, decision: "accept", id: 1, batch: [1] }, vi.fn())).rejects.toThrow(
      "Suggestions changed"
    );
    await act(1);
    expect(disk.get(notebook.ids[0])).toBe(preview.after);
    expect(review.snapshot().proposals.map((p) => p.state)).toEqual(["accepted", "accepted"]);
    expect(() => change("标题", "内容")).toThrow();
    call("edit", { ref: "n1", version: 2, text: "再改", reason: "全文" });
    await act(3);
    expect(review.preview(3)).toMatchObject({ before: original, after: "再改" });
    await expect(act(1, "undo")).rejects.toThrow();
    await act(3, "undo");
    await act(1, "undo");
    expect(disk.get(notebook.ids[0])).toBe(original);
    expect(call("read", { ref: "n1" })).toMatchObject({ version: 5, text: original });
  });
  it("rejects collisions, detects subsequent changes on undo and refreshes linked notes", async () => {
    const { review, act, disk, call } = setup();
    const draft = {
      name: "新稿.md",
      text: "[原文](a.md)",
      reason: "提纲",
      sources: [{ ref: "n1", version: 1, line: 1 }]
    };
    call("draft", draft);
    expect(review.snapshot().proposals[0].citations[0].excerpt).toBe("第一行");
    expect(() => call("draft", draft)).toThrow();
    disk.set("资料/新稿.md", "已存在");
    await expect(act(1)).rejects.toThrow("conflict");
    disk.delete("资料/新稿.md");
    await act(1);
    expect(call("inspect", { ref: "n1" })).toMatchObject({ backlinks: [{ ref: "n3" }] });
    disk.set("资料/新稿.md", "用户已修改");
    await expect(act(1, "undo")).rejects.toThrow("conflict");
    expect(disk.get("资料/新稿.md")).toBe("用户已修改");
    disk.set("资料/新稿.md", draft.text);
    await act(1, "undo");
    expect(call("inspect", { ref: "n1" })).toMatchObject({ backlinks: [] });
    expect(() => call("read", { ref: "n3" })).toThrow();
  });
  it("serializes reviews and checks expiry and task identity", async () => {
    const { review, call, change, act } = setup();
    change("第一行", "新标题");
    await expect(review.decide({ task: "another", decision: "accept", id: 1 }, vi.fn())).rejects.toThrow();
    const operation = act(1);
    expect(() => call("catalog")).toThrow("progress");
    await expect(act(1)).rejects.toThrow();
    await operation;
    vi.spyOn(Date, "now").mockReturnValue(review.expires);
    expect(() => call("status")).toThrow();
    await expect(act(1, "undo")).rejects.toThrow();
  });
  it("requires the actual task secret on the local transport and closes connections", async () => {
    const { openBridge, socketPath } = await import("../../apps/desktop/src/main/collaboration/bridge");
    const { review } = setup();
    let allowed = true;
    const close = await openBridge(
      review,
      () => allowed,
      (method, args) => review.call(method, args)
    );
    const request = (task: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = connect(socketPath(review.task));
        socket.on("error", reject);
        socket.on("connect", () => socket.write(JSON.stringify({ task, method: "read", args: { ref: "n1" } }) + "\n"));
        socket.once("data", (buffer) => resolve(buffer.toString()));
      });
    try {
      expect(await request("invalid")).not.toContain("独立段落");
      expect(await request(review.task)).toContain("独立段落");
      allowed = false;
      expect(await request(review.task)).not.toContain("独立段落");
    } finally {
      close();
    }
    await expect(request(review.task)).rejects.toThrow();
  });
});
