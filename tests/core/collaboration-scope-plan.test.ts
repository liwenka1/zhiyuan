import { describe, expect, it, vi } from "vitest";
import { planScope } from "../../apps/desktop/src/renderer/src/features/collaboration/scope-plan";
import { canLeaveWorkspace, guardWorkspaceDrafts } from "../../apps/desktop/src/renderer/src/lib/workspace-drafts";
import { draftKey, RoleDrafts } from "../../apps/desktop/src/renderer/src/features/collaboration/role-drafts";
const files = [
  "a.md",
  "B/a.md",
  "B/b.markdown",
  "Z.md",
  "B/a.pdf",
  "a.docx",
  "a.xlsx",
  "a.csv",
  "a.ts",
  "wiki/Topic.md",
  "photo.png"
].map((id) => ({ id, filePath: "/workspace/" + id }));
const plan = (...ids: string[]) => planScope(files, undefined, { ids });
describe("permission preview", () => {
  it("starts empty without a caller-specified target", () => {
    for (const notes of [files, files.filter((file) => file.id.endsWith(".ts")), []]) {
      const draft = planScope(notes)!;
      expect(draft.options[0]).toEqual({ scope: "materials", ids: [], folder: "" });
      expect(draft.documents).toEqual([]);
    }
  });
  it("selects the exact named object, including when titles match", () => {
    expect(plan("B/a.md")!.options[0]).toEqual({ scope: "note", folder: "B", ids: ["B/a.md"] });
    expect(planScope(files, "B")!.options[0].ids).toEqual(["B/a.md", "B/b.markdown"]);
    expect(plan("B/a.pdf")!.documents).toEqual(["B/a.pdf"]);
  });
  it("distinguishes a file selection from a text range", () => {
    const selection = { from: 1, text: "甲".repeat(240) };
    expect(planScope(files, undefined, { ids: ["a.md"], selection })!.options[0]).toMatchObject({
      scope: "selection",
      selection
    });
    expect(plan("a.md")!.options[0]).not.toHaveProperty("selection");
    for (const ids of [["a.pdf"], ["a.ts"], ["a.md", "B/a.md"], ["a.docx"]])
      expect(planScope(files, undefined, { ids, selection })).toBeUndefined();
  });
  it("keeps multi-select scoped to compatible paths and documents", () => {
    const chosen = plan("B/a.md", "a.md", "a.xlsx", "a.docx", "a.md")!;
    expect(chosen.options[0]).toMatchObject({ scope: "workspace", ids: ["B/a.md", "a.md"] });
    expect(chosen.documents).toEqual(["a.xlsx", "a.docx"]);
    const src = plan("a.ts", "a.csv", "a.md")!;
    expect(src.options[0]).toMatchObject({ scope: "project", ids: ["a.ts", "a.md"] });
    expect(src.documents).toEqual(["a.csv"]);
  });
  it("reports incompatible files without granting them or falling back to all files", () => {
    const result = plan("photo.png", "a.md", "wiki/Topic.md", "a.docx")!;
    expect(result.skipped).toEqual(["photo.png", "wiki/Topic.md"]);
    expect(result.options[0].ids).toEqual(["a.md"]);
    expect(result.documents).toEqual(["a.docx"]);
    expect(plan("a.md", "missing.png")).toBeUndefined();
  });
  it("doesn't expand stale or unsupported targets", () => {
    for (const ids of [[], ["wiki/Topic.md"], ["B/a.md", "missing.md"], ["photo.png"]])
      expect(plan(...ids)).toBeUndefined();
    expect(planScope([{ id: "untitled.md" }], undefined, { ids: ["untitled.md"] })).toBeUndefined();
  });
});
describe("draft lifetime", () => {
  it("isolates new memory drafts by role, source and workspace", () => {
    const page = { kind: "entry" as const };
    expect(draftKey(page, "p")).not.toEqual(draftKey(page, null));
    const seed = { title: "same", text: "same", source: { kind: "wiki" as const, file: "x.md", library: "one" } };
    expect(draftKey({ ...page, seed }, "p")).not.toEqual(
      draftKey({ ...page, seed: { ...seed, source: { ...seed.source, library: "two" } } }, "p")
    );
    const store = new RoleDrafts();
    const key = draftKey(page, null);
    store.activate(key);
    store.items.set(key, { owner: null, page, fields: { title: "draft", text: "secret" } });
    expect(new RoleDrafts().items.size).toBe(0);
    store.discard(key);
    expect(store.resume).toBeUndefined();
    expect(store.items.size).toBe(0);
  });
  it("a cancelled leave does not unregister the guard", () => {
    const ask = vi.fn(() => false),
      remove = guardWorkspaceDrafts(ask);
    try {
      expect(canLeaveWorkspace()).toBe(false);
      expect(canLeaveWorkspace()).toBe(false);
      expect(ask).toHaveBeenCalledTimes(2);
    } finally {
      remove();
    }
    expect(canLeaveWorkspace()).toBe(true);
  });
});
