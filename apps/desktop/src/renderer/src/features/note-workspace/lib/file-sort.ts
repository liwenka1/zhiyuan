import { getWorkspaceEntryName } from "@/lib/workspace-paths";
import type { Note } from "@/types";

export const sortFields = ["name", "createdAt", "updatedAt"] as const;
export const sortDirections = ["asc", "desc"] as const;

export interface FileSort {
  field: (typeof sortFields)[number];
  direction: (typeof sortDirections)[number];
}

export const defaultFileSort: FileSort = { field: "updatedAt", direction: "desc" };

const collator = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true, sensitivity: "base" });

export function sortWorkspaceFiles(files: readonly Note[], { field, direction }: FileSort) {
  const sign = direction === "asc" ? 1 : -1;
  // Parse each timestamp once, keeping the store order intact for search and other consumers.
  const entries = files.map((file) => ({
    file,
    name: file.fileName || getWorkspaceEntryName(file.id),
    time: field === "name" ? 0 : Date.parse(file[field] ?? "")
  }));

  entries.sort((a, b) => {
    const pinned = Number(!!b.file.isPinned) - Number(!!a.file.isPinned);
    if (pinned) return pinned;
    const missing = Number(Number.isNaN(a.time)) - Number(Number.isNaN(b.time));
    if (missing) return missing;
    const time = a.time - b.time;
    if (time) return sign * time;

    // Equal timestamps use name order. Resolve same names and collator ties by relative path.
    const byName =
      collator.compare(a.name, b.name) ||
      collator.compare(a.file.id, b.file.id) ||
      (a.file.id < b.file.id ? -1 : a.file.id > b.file.id ? 1 : 0);
    return field === "name" ? sign * byName : byName;
  });
  return entries.map(({ file }) => file);
}
