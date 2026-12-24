import { describe, expect, it } from "vitest";
import { searchContent, type ContentBatch } from "@/components/app/content-search";

describe("local Markdown content search", () => {
  const id = "京都/住处/计划.md";
  const request = 1;
  const query = "[A.+]";

  it("locates literal, case-insensitive matches in CodeMirror coordinates, one per line", () => {
    const content = "标题\r\n京都🌅[a.+]再来[A.+]\r[A.+]\n[axxx]";
    const { matches } = searchContent({ request, query, files: [{ id, content }], limit: 10 }, new Map());
    expect(matches).toMatchObject([
      { id, name: "计划.md", line: 2, column: 4, match: "[a.+]", before: "京都🌅", after: "再来[A.+]" },
      { id, line: 3, column: 0, match: "[A.+]" }
    ]);
  });

  it("refreshes cached drafts, drops removed paths, and scans transient overflow without caching it", () => {
    const cache = new Map<string, string>();
    const search = (files: ContentBatch["files"], removed?: string[]) =>
      searchContent({ request, query, files, removed, limit: 1 }, cache).matches;
    expect(search([{ id, content: "…", cache: true }])).toEqual([]);
    expect(search([{ id, content: query, cache: true }])).toHaveLength(1);
    expect(search([{ id }])).toHaveLength(1);
    expect(search([{ id }], [id])).toEqual([]);
    expect(search([{ id, content: query }])).toHaveLength(1);
    expect(cache.size).toBe(0);
    expect(
      search([
        { id, content: query + "\n" + query },
        { id: "other.md", content: "later", cache: true }
      ])
    ).toHaveLength(1);
    expect(cache.get("other.md")).toBe("later");
  });
});
