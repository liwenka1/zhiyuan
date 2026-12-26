import { extension, workspaceFileExtensions, workspaceFileKind } from "@shared/workspace-files";
import type { Note } from "@/types";

// 两组共用同一个类型筛选条件，菜单顺序不随文件数量或勾选状态变化。
export const commonFileKinds = [
  "markdown",
  "plainText",
  "wordProcessing",
  "spreadsheet",
  "pdf",
  "image",
  "code"
] as const;
export const moreFileKinds = ["presentation", "ebook", "data", "audio", "video", "archive"] as const;
export const fileKinds = [...commonFileKinds, ...moreFileKinds] as const;
export const modifiedRanges = ["any", "today", "week", "month"] as const;
export type FileMetadata = Pick<Note, "updatedAt" | "isPinned">;
export type FileCategory = (typeof fileKinds)[number];
export type FileType = FileCategory | `.${string}`;

// 只在模块初始化时建立映射，筛选、类型计数和导入提示共用同一份索引。
function categoryForExtension(ext: string): FileCategory {
  const kind = workspaceFileKind("." + ext);
  if (kind === "text" || kind === "document") {
    if (["txt", "log"].includes(ext)) return "plainText";
    if (["json", "jsonc", "jsonl", "xml", "yaml", "yml", "toml", "ini", "conf", "properties"].includes(ext))
      return "data";
    if (["xls", "xlsx", "ods", "csv", "tsv"].includes(ext)) return "spreadsheet";
    if (["ppt", "pptx", "odp"].includes(ext)) return "presentation";
    if (ext === "pdf") return "pdf";
    if (ext === "epub") return "ebook";
    return kind === "text" ? "code" : "wordProcessing";
  }
  return kind ?? "markdown";
}

const categories = new Map(workspaceFileExtensions.map((ext) => [ext, categoryForExtension(ext)]));
export interface FileFilter {
  // 空数组表示不限类型。大类和精确扩展名是两种互斥的选择方式，各自支持多选。
  types: FileType[];
  modified: (typeof modifiedRanges)[number];
  pinnedOnly: boolean;
}

export const allFiles: FileFilter = { types: [], modified: "any", pinnedOnly: false };
export const notesOnly: FileFilter = { ...allFiles, types: ["markdown"] };

export function onlyMarkdown(filter: FileFilter) {
  return filter.types.length === 1 && filter.types[0] === "markdown";
}

export function hasFileFilter(filter: FileFilter) {
  return filter.types.length > 0 || filter.modified !== "any" || filter.pinnedOnly;
}

export function toggleFileType(types: FileType[], value: FileType): FileType[] {
  if (types.includes(value)) return types.filter((type) => type !== value);
  if (!types.length || types[0].startsWith(".") !== value.startsWith(".")) return [value];
  if (!value.startsWith(".") && types.length + 1 === fileKinds.length) return [];
  return [...types, value];
}

function isFileType(value: unknown): value is FileType {
  if (typeof value !== "string") return false;
  if (value.startsWith(".")) return categories.has(value.slice(1));
  return fileKinds.some((kind) => kind === value);
}

export function parseFileFilter(raw: string | null, fallback: FileFilter): FileFilter {
  if (!raw) return fallback;
  try {
    const saved = JSON.parse(raw);
    if (
      !Array.isArray(saved?.types) ||
      !modifiedRanges.includes(saved.modified) ||
      typeof saved.pinnedOnly !== "boolean"
    )
      return fallback;
    // 旧工作区保存的两个大类沿用新的用途划分，精确后缀保持不变。
    const expanded = saved.types.flatMap((type: unknown) => {
      if (type === "text") return ["plainText", "code", "data"];
      if (type === "document") return ["wordProcessing", "spreadsheet", "presentation", "pdf", "ebook"];
      return [type];
    });
    if (!expanded.every(isFileType)) return fallback;
    const types = [...new Set<FileType>(expanded)];
    if (types.some((type) => type.startsWith(".") !== types[0].startsWith("."))) return fallback;
    const allCategories = types.length === fileKinds.length && !types[0].startsWith(".");
    return { types: allCategories ? [] : types, modified: saved.modified, pinnedOnly: saved.pinnedOnly };
  } catch {
    return fallback;
  }
}

export function fileTypeMatcher(types: readonly FileType[]) {
  if (!types.length) return () => true;
  const selected = new Set(types);
  if (types[0].startsWith(".")) return (id: string) => selected.has(`.${extension(id)}`);
  // 无扩展名的内存草稿也属于笔记。
  return (id: string) => selected.has(categories.get(extension(id)) ?? "markdown");
}

export function filterFileMetadata<T extends FileMetadata>(
  files: T[],
  { pinnedOnly, modified }: Pick<FileFilter, "modified" | "pinnedOnly">,
  today: number
) {
  if (!pinnedOnly && modified === "any") return files;
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  start.setDate(start.getDate() - (modified === "month" ? 29 : modified === "week" ? 6 : 0));
  end.setDate(end.getDate() + 1);
  return files.filter((file) => {
    if (pinnedOnly && !file.isPinned) return false;
    if (modified === "any") return true;
    const time = Date.parse(file.updatedAt ?? "");
    return time >= start.getTime() && time < end.getTime();
  });
}

export function countFileTypes(files: readonly Pick<Note, "id">[]) {
  const counts = new Map<FileType, number>();
  const add = (type: FileType) => counts.set(type, (counts.get(type) ?? 0) + 1);
  for (const file of files) {
    const ext = extension(file.id);
    const kind = categories.get(ext);
    add(kind ?? "markdown");
    if (kind) add(`.${ext}`);
  }
  return counts;
}
