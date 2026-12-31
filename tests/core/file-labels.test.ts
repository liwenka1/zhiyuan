import { it, expect } from "vitest";
import {
  countByFolder,
  distinguishingPaths
} from "../../apps/desktop/src/renderer/src/features/note-workspace/lib/file-labels";
it("adds only enough path to disambiguate matching titles", () => {
  const files = ["东/采访/笔记.md", "西/采访/笔记.md", "南/笔记.md", "笔记.md"].map((id) => ({ id, title: "笔记" }));
  const labels = distinguishingPaths([...files, { title: "其他", id: "东/其他.md" }]);
  expect([...labels.values()]).toEqual(["东/采访", "西/采访", "南", "./"]);
  expect([...distinguishingPaths(["x/a.md", "x/a.markdown"].map((id) => ({ id, title: "a" }))).values()]).toEqual([
    "x/a.md",
    "x/a.markdown"
  ]);
});
it("keeps nested folder counts consistent with the include children switch", () => {
  const files = [{ folderId: "A/B" }, { folderId: "A/B" }, { folderId: "A" }, { folderId: null }];
  expect(countByFolder(files, true).get("A")).toBe(3);
  expect(countByFolder(files, false).get("A")).toBe(1);
  expect(countByFolder(files.slice(0, 2), true).get("A")).toBe(2);
});
