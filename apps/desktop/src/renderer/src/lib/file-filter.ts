import { extension, workspaceFileKind, type WorkspaceFileKind } from "@shared/workspace-files";
import type { Note } from "@/types";

export const fileKinds = ["markdown", "text", "document", "image", "audio", "video", "archive"] as const;
export const modifiedRanges = ["any", "today", "week", "month"] as const;
export type FileMetadata = Pick<Note, "updatedAt" | "isPinned">;
export type FileType = WorkspaceFileKind | `.${string}`;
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
  if (value.startsWith(".")) return value === "." + extension(value) && !!workspaceFileKind(value);
  return fileKinds.some((kind) => kind === value);
}

export function parseFileFilter(raw: string | null, fallback: FileFilter): FileFilter {
  if (!raw) return fallback;
  try {
    const saved = JSON.parse(raw);
    if (
      !Array.isArray(saved?.types) ||
      !saved.types.every(isFileType) ||
      !modifiedRanges.includes(saved.modified) ||
      typeof saved.pinnedOnly !== "boolean"
    )
      return fallback;
    const types = [...new Set<FileType>(saved.types)];
    if (types.some((type) => type.startsWith(".") !== types[0].startsWith("."))) return fallback;
    return { types, modified: saved.modified, pinnedOnly: saved.pinnedOnly };
  } catch {
    return fallback;
  }
}

export function fileTypeMatcher(types: readonly FileType[]) {
  if (!types.length) return () => true;
  const selected = new Set(types);
  if (types[0].startsWith(".")) return (id: string) => selected.has(`.${extension(id)}`);
  // 无扩展名的内存草稿也属于笔记。
  return (id: string) => selected.has(workspaceFileKind(id) ?? "markdown");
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
    const kind = workspaceFileKind(file.id);
    add(kind ?? "markdown");
    if (kind) add(`.${extension(file.id)}`);
  }
  return counts;
}
