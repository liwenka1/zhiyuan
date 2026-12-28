import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import type { ShareNotes } from "@shared/collaboration";
import { NoteHistory, activity } from "../../apps/desktop/src/main/collaboration/history";
import { SharedHistory } from "../../apps/desktop/src/main/collaboration/shared-history";
import { Conversations, type SavedTurn } from "../../apps/desktop/src/main/collaboration/conversations";
import { validateScope } from "../../apps/desktop/src/main/collaboration/review";

describe("access to previous work", () => {
  let root: string, history: NoteHistory, store: Conversations;
  const basic: ShareNotes = { scope: "materials", ids: [], folder: "" };
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "zy-shared-"));
    history = new NoteHistory(root);
    store = new Conversations(path.join(root, "app"), root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  function past() {
    const group = activity({ ...basic, ids: ["hidden.md"], goal: "先讨论布局" });
    const add = (name: string, text: string) =>
      history
        .begin(group, { file: name, before: "before", after: text, action: "edit", reason: "减少误触" })
        .commit(null);
    add("t.ts", "x".repeat(16201));
    add("omitted.ts", "hidden content");
    return { group, add, id: history.list().items.find((row) => row.file === "t.ts")!.id };
  }
  it("only exposes approved metadata, never other change paths, task keys or sources", async () => {
    const { id, group } = past();
    const grant = new SharedHistory({ ...basic, historyIds: [id] }, history, store);
    const info = await grant.read({ query: "误触" });
    expect(info).toMatchObject({
      items: [{ file: "t.ts", ref: "h1", goal: "先讨论布局", reason: "减少误触" }],
      next: null
    });
    for (const hidden of ["hidden.md", "hidden content", "omitted.ts", "xxxx", group.groupId])
      expect(JSON.stringify(info)).not.toContain(hidden);
    expect(await grant.read({ query: "omitted" })).toMatchObject({ items: [] });
    await expect(grant.read({ ref: "h1", part: "before" })).rejects.toThrow();
    await expect(grant.read({ ref: "h2", part: "after" })).rejects.toThrow();
    await expect(grant.read({ ref: "c1", part: "messages" })).rejects.toThrow();
  });
  it("pins exact historical file content while later edits continue", async () => {
    const { id, add } = past();
    const share = { ...basic, historyIds: [id], historyText: true };
    const grant = new SharedHistory(share, history, store);
    add("t.ts", "later");
    expect(await grant.read({ ref: "h1", part: "after" })).toMatchObject({ text: "x".repeat(16000), next: 16000 });
    expect(await grant.read({ ref: "h1", part: "after", offset: 16000 })).toMatchObject({
      text: "x".repeat(201),
      next: null
    });
    expect(await grant.read({ ref: "h1", part: "before" })).toMatchObject({ text: "before" });
    expect(() => new SharedHistory(share, history, store)).toThrow();
  });
  it("only matches opted-in conversations and refuses replaced snapshots", async () => {
    const { id, group } = past();
    const chat: SavedTurn = {
      threadId: randomUUID(),
      turnId: randomUUID(),
      created: Date.now(),
      groupId: group.groupId,
      starred: false,
      snapshot: "partial",
      title: "讨论",
      messages: [{ role: "user", target: true, text: "保留操作习惯 " + "a".repeat(48) }]
    };
    await store.save(chat);
    const token = { ...basic, discussionIds: [group.groupId], historyIds: [id] };
    const grant = new SharedHistory(token, history, store);
    await grant.prepare();
    const matches = await grant.read({ query: "习惯" });
    expect(matches).toMatchObject({ items: [{ group: "t1", ref: "c1", partial: true }] });
    const answer = JSON.stringify(await grant.read({ ref: "c1", part: "messages" }));
    expect(answer).toContain("保留操作习惯");
    for (const hidden of [chat.threadId, group.groupId, chat.turnId, "a".repeat(48)])
      expect(answer).not.toContain(hidden);
    await store.save({ ...chat, messages: [{ role: "assistant", text: "later response", target: true }] });
    await expect(grant.read({ ref: "c1", part: "messages" })).rejects.toThrow();
    expect(await grant.read({ query: "later" })).toMatchObject({ items: [] });
  });
  it("does not consult conversations without a grant and validates bounds", async () => {
    const read = vi.spyOn(store, "read");
    const grant = new SharedHistory(basic, history, store);
    await grant.prepare();
    await expect(grant.read({})).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    for (const ids of [[1, 1], [-1], [0], Array.from({ length: 49 }, (_, i) => i + 1)])
      expect(() => validateScope({ ...basic, historyIds: ids })).toThrow();
    expect(() => validateScope({ ...basic, discussionIds: ["../../"] })).toThrow();
    expect(() => validateScope({ ...basic, historyText: true, discussionIds: [randomUUID()] })).toThrow();
    expect(() => validateScope({ ...basic, historyIds: [1] })).not.toThrow();
  });
});
