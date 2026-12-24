// @vitest-environment jsdom
import { it, expect } from "vitest";
import { columnName, parseDelimited, MAX_COLS } from "@/features/editor/components/file-preview/tables";
import { staticDocument } from "@/features/editor/components/file-preview/safe-html";
import { workspaceFileMode } from "@shared/workspace-files";

it("keeps editing, preview and fallback mutually exclusive", () => {
  for (const name of ["a.md", "a.MARKDOWN", "a.yml", "a.ts", "a.html", "a.mdx", "a.csv", "a.tsv", "a.txt"])
    expect(workspaceFileMode(name)).toBe("edit");
  for (const name of ["a.xlsx", "a.pdf", "a.doc", "a.jpg", "a.webm", "a.mp3", "a.epub"])
    expect(workspaceFileMode(name)).toBe("preview");
  for (const name of ["a.zip", "a.bin", "a.7z"]) expect(workspaceFileMode(name)).toBe("unavailable");
});
it("shows CSV and TSV literally, including quotes, BOM, formula text and multiline cells", () => {
  expect(parseDelimited('\ufeffname,price\r\n"A, ""B""","1\r\n2"\r\n001,=1+2\r\n', "csv").rows).toEqual([
    ["name", "price"],
    ['A, "B"', "1\r\n2"],
    ["001", "=1+2"]
  ]);
  expect(parseDelimited("a\t\tc\n1\t2\t3\n", "tsv").rows).toEqual([
    ["a", "", "c"],
    ["1", "2", "3"]
  ]);
  expect(() => parseDelimited('a,"broken', "csv")).toThrow();
  expect(parseDelimited("a,".repeat(MAX_COLS + 2), "csv")).toMatchObject({ truncated: true, columns: MAX_COLS });
  expect([0, 25, 26, 51, 52].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA"]);
});
it("keeps readable content but removes actions, remote image loads and active embedded content", () => {
  const safe = staticDocument(
    '<!doctype html><meta http-equiv="refresh" content="0;url=https://invalid.test/"><script>alert(1)</script><a href="https://invalid.test/">Link</a><iframe src="https://invalid.test/"></iframe><div style="background:url(https://invalid.test/)"><img src="https://invalid.test/" onerror="alert()"><h1>Hello</h1></div>'
  );
  expect(safe).toContain("<h1>Hello</h1>");
  expect(safe).toContain("Link");
  expect(safe).toContain("default-src 'none'");
  expect(safe).not.toMatch(/invalid\.test|<script|onerror|<iframe|refresh/i);
});
