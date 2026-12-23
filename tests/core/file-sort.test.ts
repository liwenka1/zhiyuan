import { expect, it } from "vitest";
import { defaultFileSort, sortWorkspaceFiles, type FileSort } from "@/features/note-workspace/lib/file-sort";
import type { Note } from "@/types";

const file = (id: string, props: Partial<Note> = {}): Note => ({ id, title: id, content: "", ...props });
const ids = (files: readonly Note[], sort = defaultFileSort) => sortWorkspaceFiles(files, sort).map((item) => item.id);

const picture = file("2.png", { createdAt: "2026-01-02", updatedAt: "2026-03-01" });
const note = file("10.md", { createdAt: "2026-01-01", updatedAt: "2026-02-01" });
const video = file("1.mp4", { createdAt: "2026-01-03", updatedAt: "2026-01-01" });
const pinned = file("3.md", { isPinned: true, createdAt: "2026-01-02", updatedAt: "2026-02-01" });

it.each([
  ["name", "asc", ["1.mp4", "2.png", "10.md"]],
  ["name", "desc", ["10.md", "2.png", "1.mp4"]],
  ["createdAt", "asc", ["10.md", "2.png", "1.mp4"]],
  ["createdAt", "desc", ["1.mp4", "2.png", "10.md"]],
  ["updatedAt", "asc", ["1.mp4", "10.md", "2.png"]],
  ["updatedAt", "desc", ["2.png", "10.md", "1.mp4"]]
] as const)("mixes files by %s %s and always keeps pins on top", (field, direction, order) => {
  const files = Object.freeze([note, picture, pinned, video]);
  expect(ids(files, { field, direction })).toEqual([pinned.id, ...order]);
});

it("defaults to newest edits first and applies the same order within pinned notes", () => {
  const latest = { ...note, isPinned: true, updatedAt: "2026-02-02" };
  expect(ids([picture, pinned, latest, video])).toEqual([latest.id, pinned.id, picture.id, video.id]);
});

it("compares basenames by pinyin and natural numbers across folders, with deterministic path ties", () => {
  const files = ["B/重庆.md", "B/阿2.md", "A/阿10.md", "B/阿2.png", "A/阿2.md", "A/八.md"].map((id) => file(id));
  const sort: FileSort = { field: "name", direction: "asc" };
  const order = ["A/阿2.md", "B/阿2.md", "B/阿2.png", "A/阿10.md", "A/八.md", "B/重庆.md"];
  expect(ids(files, sort)).toEqual(order);
  expect(ids(files.reverse(), sort)).toEqual(order);
});

it("orders equal times consistently and keeps missing or invalid dates last in either direction", () => {
  const files = [
    file("A.md"),
    file("a.md", { updatedAt: "broken" }),
    file("b2.md", { updatedAt: "2026-03-01T08:00:00+08:00" }),
    picture
  ];
  for (const direction of ["asc", "desc"] as const) {
    const sort = { field: "updatedAt", direction } as const;
    expect(ids(files, sort)).toEqual(["2.png", "b2.md", "A.md", "a.md"]);
    expect(ids([...files].reverse(), sort)).toEqual(ids(files, sort));
  }
});
