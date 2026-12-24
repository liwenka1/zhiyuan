import { useViewStore } from "@/stores/use-view-store";
import { isAttachment } from "@shared/workspace-files";
import { useMemo } from "react";
import { useNoteStore, useFolderStore, useWorkspaceStore } from "@/stores";
import { inFolder, parentFolderId, resolveNoteRelativePath } from "@/lib/workspace-paths";
import { useFileSort } from "./use-file-sort";
import { sortWorkspaceFiles } from "../lib/file-sort";

/**
 * 笔记数据派生 Hook
 * 负责过滤、排序等数据处理逻辑
 */
export function useNoteData() {
  const folders = useFolderStore((state) => state.folders);
  const files = useNoteStore((state) => state.notes);
  const showOtherFiles = useViewStore((state) => state.showOtherFiles);
  const notes = useMemo(
    () => (showOtherFiles ? files : files.filter((file) => !isAttachment(file.id))),
    [files, showOtherFiles]
  );
  const selectedFolderId = useFolderStore((state) => state.selectedFolderId);
  const includeChildren = useFolderStore((state) => state.includeChildren);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const { fileSort, setFileSort } = useFileSort(workspacePath);
  const formattedNotes = useMemo(() => {
    const filteredNotes = selectedFolderId
      ? notes.filter((note) => inFolder(note.folderId, selectedFolderId, includeChildren))
      : notes;
    const titleCounts = new Map<string, number>();
    for (const note of filteredNotes) titleCounts.set(note.title, (titleCounts.get(note.title) ?? 0) + 1);

    return sortWorkspaceFiles(filteredNotes, fileSort).map((note) => ({
      id: note.id,
      title: note.title,
      filePath: note.filePath,
      relativePath:
        (titleCounts.get(note.title) ?? 0) > 1
          ? (resolveNoteRelativePath(note, workspacePath) ?? undefined)
          : undefined,
      childPath:
        selectedFolderId && note.folderId && note.folderId !== selectedFolderId
          ? note.folderId
              .slice(selectedFolderId.length + 1)
              .split("/")
              .join(" / ")
          : undefined,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      isPinned: note.isPinned
    }));
  }, [notes, selectedFolderId, includeChildren, workspacePath, fileSort]);

  // 单次遍历建立计数，避免每个文件夹都重新扫描全部笔记（O(F*N)）。
  const foldersWithCount = useMemo(() => {
    const direct = new Map<string, number>();
    for (const note of notes) {
      if (note.folderId) direct.set(note.folderId, (direct.get(note.folderId) ?? 0) + 1);
    }
    const noteCounts = new Map(direct);
    for (const [id, count] of direct) {
      for (let parent = parentFolderId(id); parent; parent = parentFolderId(parent)) {
        noteCounts.set(parent, (noteCounts.get(parent) ?? 0) + count);
      }
    }

    return folders.map((folder) => ({
      ...folder,
      noteCount: noteCounts.get(folder.id) ?? 0
    }));
  }, [folders, notes]);

  return {
    fileSort,
    setFileSort,
    totalNoteCount: notes.length,
    formattedNotes,
    foldersWithCount
  };
}
