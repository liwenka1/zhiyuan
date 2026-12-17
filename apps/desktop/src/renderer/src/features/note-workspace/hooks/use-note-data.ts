import { useViewStore } from "@/stores/use-view-store";
import { isAttachment } from "@shared/workspace-files";
import { useMemo } from "react";
import { useNoteStore, useFolderStore, useWorkspaceStore } from "@/stores";
import { resolveNoteRelativePath } from "@/lib/workspace-paths";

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
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  // 格式化笔记列表数据（置顶笔记排在前面，相同状态下按更新时间排序）
  const formattedNotes = useMemo(() => {
    const filteredNotes = selectedFolderId ? notes.filter((note) => note.folderId === selectedFolderId) : notes;
    const titleCounts = new Map<string, number>();
    for (const note of filteredNotes) titleCounts.set(note.title, (titleCounts.get(note.title) ?? 0) + 1);

    return [...filteredNotes]
      .sort((a, b) => {
        // 先排列笔记，再按同样的时间顺序排列附件。
        const byType = Number(isAttachment(a.id)) - Number(isAttachment(b.id));
        if (byType) return byType;
        // 1. 置顶笔记优先
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;

        // 2. 相同置顶状态下，按更新时间降序（最新的在前）
        const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return timeB - timeA;
      })
      .map((note) => ({
        id: note.id,
        title: note.title,
        filePath: note.filePath,
        relativePath:
          (titleCounts.get(note.title) ?? 0) > 1
            ? (resolveNoteRelativePath(note, workspacePath) ?? undefined)
            : undefined,
        updatedAt: note.updatedAt,
        isPinned: note.isPinned
      }));
  }, [notes, selectedFolderId, workspacePath]);

  // 单次遍历建立计数，避免每个文件夹都重新扫描全部笔记（O(F*N)）。
  const foldersWithCount = useMemo(() => {
    const noteCounts = new Map<string, number>();
    for (const note of notes) {
      if (note.folderId) noteCounts.set(note.folderId, (noteCounts.get(note.folderId) ?? 0) + 1);
    }

    return folders.map((folder) => ({
      ...folder,
      noteCount: noteCounts.get(folder.id) ?? 0
    }));
  }, [folders, notes]);

  return {
    totalNoteCount: notes.length,
    formattedNotes,
    foldersWithCount
  };
}
