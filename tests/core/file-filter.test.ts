import { expect, it } from "vitest";
import { workspaceFileExtensions, workspaceFileMode } from "@shared/workspace-files";
import {
  allFiles,
  countFileTypes,
  fileKinds,
  fileTypeMatcher,
  filterFileMetadata,
  notesOnly,
  parseFileFilter,
  toggleFileType
} from "@/lib/file-filter";

it("supports multi-select categories or exact extensions and keeps unsaved drafts visible as notes", () => {
  const ids = [
    "note.md",
    "long.MARKDOWN",
    "unsaved",
    "lib/a.Ts",
    "lib/b.js",
    "data.csv",
    "cover.PNG",
    "song.MP3",
    "v.mp4",
    "manual.pdf",
    "archive.zip"
  ];
  const matching = (types: Parameters<typeof fileTypeMatcher>[0]) => ids.filter(fileTypeMatcher(types));
  expect(matching([])).toEqual(ids);
  expect(matching(["markdown"])).toEqual(ids.slice(0, 3));
  expect(matching(["image", "video", "audio"])).toEqual(ids.slice(6, 9));
  expect(matching(["code"])).toEqual(ids.slice(3, 5));
  expect(matching(["spreadsheet"])).toEqual(["data.csv"]);
  expect(matching(["pdf", "archive"])).toEqual(ids.slice(-2));
  expect(matching([".ts", ".js"])).toEqual(ids.slice(3, 5));
  expect(matching([".md"])).toEqual(["note.md"]);
  const counts = countFileTypes(ids.map((id) => ({ id })));
  expect(counts.get("markdown")).toBe(3);
  expect(counts.get(".markdown")).toBe(1);
  expect(counts.get(".ts")).toBe(1);
  expect(toggleFileType(["image"], "video")).toEqual(["image", "video"]);
  expect(toggleFileType(["image", "video"], ".png")).toEqual([".png"]);
  expect(toggleFileType([".png"], "wordProcessing")).toEqual(["wordProcessing"]);
  expect(toggleFileType([".js", ".ts"], ".js")).toEqual([".ts"]);
  expect(toggleFileType([".ts"], ".ts")).toEqual([]);
  const withoutVideo = fileKinds.filter((kind) => kind !== "video");
  expect(toggleFileType(withoutVideo, "video")).toEqual([]);
});

it("assigns each workspace extension to exactly one matching filter and count", () => {
  const files = workspaceFileExtensions.map((ext) => ({ id: "nested/file." + ext.toUpperCase() }));
  const counts = countFileTypes(files);
  const categories = fileKinds.map((kind) => ({ kind, matches: fileTypeMatcher([kind]) }));
  for (const { id } of files) {
    expect(
      categories.filter(({ matches }) => matches(id)),
      id
    ).toHaveLength(1);
  }
  for (const { kind, matches } of categories) {
    const matched = files.filter(({ id }) => matches(id));
    expect(matched.length, kind).toBeGreaterThan(0);
    expect(counts.get(kind)).toBe(matched.length);
  }
  const group = (kind: (typeof fileKinds)[number]) =>
    workspaceFileExtensions.filter((ext) => fileTypeMatcher([kind])("test." + ext)).sort();
  expect(group("plainText")).toEqual(["log", "txt"]);
  expect(group("wordProcessing")).toEqual(["doc", "docx", "odt", "rtf"]);
  expect(group("spreadsheet")).toEqual(["csv", "ods", "tsv", "xls", "xlsx"]);
  expect(group("presentation")).toEqual(["odp", "ppt", "pptx"]);
  expect(group("pdf")).toEqual(["pdf"]);
  expect(group("ebook")).toEqual(["epub"]);
  expect(group("data")).toEqual(["conf", "ini", "json", "jsonc", "jsonl", "properties", "toml", "xml", "yaml", "yml"]);
  expect(group("code")).toEqual(expect.arrayContaining(["html", "mdx", "js", "ts", "py", "sh"]));
  expect(workspaceFileMode("data.csv")).toBe("edit");
  expect(workspaceFileMode("data.xlsx")).toBe("preview");
});

it("expands older workspace filters while preserving independent conditions and exact extensions", () => {
  const parse = (types: string[]) =>
    parseFileFilter(JSON.stringify({ types, modified: "month", pinnedOnly: true }), notesOnly);
  expect(parse(["text", "image"])).toEqual({
    types: ["plainText", "code", "data", "image"],
    modified: "month",
    pinnedOnly: true
  });
  expect(parse(["document", "pdf"]).types).toEqual(["wordProcessing", "spreadsheet", "presentation", "pdf", "ebook"]);
  expect(parse([".csv", ".tsv"]).types).toEqual([".csv", ".tsv"]);
  expect(parse(["markdown", "text", "document", "image", "audio", "video", "archive"]).types).toEqual([]);
});

it("intersects pin status and local calendar days including the whole first and last days", () => {
  const now = new Date(2026, 0, 2, 15).getTime();
  const dates = [1, 0, -1, -6, -7, -29, -30].map((offset) => ({
    id: String(offset),
    updatedAt: new Date(2026, 0, 2 + offset, offset === 0 ? 23 : 0).toISOString(),
    isPinned: offset !== -1
  }));
  dates.push({ id: "missing", updatedAt: "", isPinned: true });
  const matches = (modified: typeof allFiles.modified, pinnedOnly = false) =>
    filterFileMetadata(dates, { modified, pinnedOnly }, now).map((file) => file.id);
  expect(matches("today")).toEqual(["0"]);
  expect(matches("week")).toEqual(["0", "-1", "-6"]);
  expect(matches("month", true)).toEqual(["0", "-6", "-7", "-29"]);
  expect(matches("any", true)).toContain("missing");
  expect(matches("any")).toHaveLength(dates.length);
});

it("ignores malformed or mixed preferences and deduplicates valid saved choices", () => {
  for (const invalid of [
    { types: ["text", ".ts"] },
    { types: [".unknown"] },
    { types: "markdown" },
    { modified: "yesterday" },
    { pinnedOnly: "true" }
  ]) {
    expect(parseFileFilter(JSON.stringify({ ...allFiles, ...invalid }), notesOnly)).toEqual(notesOnly);
  }
  expect(parseFileFilter(JSON.stringify({ ...allFiles, types: [".md", ".md"] }), allFiles).types).toEqual([".md"]);
});
