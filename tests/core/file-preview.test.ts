// @vitest-environment jsdom
import { it, expect } from "vitest";
import { columnName, parseDelimited, MAX_COLS } from "@/features/editor/components/file-preview/tables";
import { staticDocument } from "@/features/editor/components/file-preview/safe-html";
import { textRanges } from "@/features/editor/components/file-preview/text-find";
import { PreviewCache } from "@/features/editor/components/file-preview/preview-cache";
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

it("matches parsed previews by exact input and format, including same-size changes", () => {
  const cache = new PreviewCache();
  const doc = { html: "<p>Read me</p>" };
  const bytes = Uint8Array.of(1, 2, 3);
  cache.put("docx", bytes, doc);
  expect(cache.get("docx", bytes.slice())).toBe(doc);
  expect(cache.get("docx", Uint8Array.of(1, 2, 4))).toBeUndefined();
  expect(cache.get("odt", bytes)).toBeUndefined();
  const sheet = { sheets: [parseDelimited("a,b", "csv")] };
  cache.put("csv", "a,b", sheet);
  expect(cache.get("csv", "a,b")).toBe(sheet);
  expect(cache.get("csv", "a,c")).toBeUndefined();
  expect(cache.get("tsv", "a,b")).toBeUndefined();
  expect(new PreviewCache().get("docx", bytes)).toBeUndefined();
});

it("bounds the parsed preview cache and never reuses failures or oversized documents", () => {
  const cache = new PreviewCache();
  for (let i = 0; i < 4; i++) cache.put("docx", Uint8Array.of(i), { html: String(i) });
  const doc = cache.get("docx", Uint8Array.of(0))!;
  cache.put("docx", Uint8Array.of(0), doc);
  cache.put("docx", Uint8Array.of(4), { html: "four" });
  expect(cache.get("docx", Uint8Array.of(1))).toBeUndefined();
  expect(cache.get("docx", Uint8Array.of(0))).toBe(doc);
  const bytes = Uint8Array.of(5);
  cache.put("docx", bytes, { error: true });
  cache.put("docx", bytes, { html: "a".repeat(600000) });
  cache.put("xlsx", bytes, { sheets: [parseDelimited("1,2\n".repeat(6000), "csv")] });
  expect(cache.get("docx", bytes)).toBeUndefined();
  expect(cache.get("xlsx", bytes)).toBeUndefined();
  const large = new Uint8Array(600000);
  cache.put("docx", large, { html: "large" });
  expect(cache.get("docx", large)).toBeUndefined();
});

it("finds literal text across inline emphasis, but never merges paragraphs, cells or scripts", () => {
  const body = document.createElement("article");
  body.innerHTML =
    "<p>中<b>文 A</b>.[bc]</p><p>after</p><script>after</script><table><tr><td>1</td><td>2</td></tr></table>";
  expect(textRanges(body, "中文 a.[bc]").hits.map((r) => r.toString())).toEqual(["中文 A.[bc]"]);
  expect(textRanges(body, "after").hits).toHaveLength(1);
  expect(textRanges(body, "12").hits).toHaveLength(0);
  expect(textRanges(body, "]after").hits).toHaveLength(0);
  expect(textRanges(body, "").hits).toHaveLength(0);
});
