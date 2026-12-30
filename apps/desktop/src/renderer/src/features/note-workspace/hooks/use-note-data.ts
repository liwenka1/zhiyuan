import { useCallback, useMemo, useState } from "react";
import { countFileTypes, filterFileMetadata, fileTypeMatcher, type FileFilter } from "@/lib/file-filter";
import { setFileFilter, useFileFilter } from "@/stores/use-file-filter";
import { useLocalDay } from "./use-local-day";
import { useViewStore } from "@/stores/use-view-store";
import { useNoteStore, useFolderStore, useWorkspaceStore } from "@/stores";
import { inFolder, parentFolderId } from "@/lib/workspace-paths";
import { useFileSort } from "./use-file-list-preferences";
import { sortWorkspaceFiles } from "../lib/file-sort";

/**
 * 笔记数据派生 Hook
 * 负责过滤、排序等数据处理逻辑
 */
export function useNoteData() {
  const folders = useFolderStore((state) => state.folders);
  const files = useNoteStore((state) => state.notes);
  const selectedFolderId = useFolderStore((state) => state.selectedFolderId);
  const includeChildren = useFolderStore((state) => state.includeChildren);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const { fileSort, setFileSort } = useFileSort(workspacePath);
  const fileFilter = useFileFilter(workspacePath);
  const { types, modified, pinnedOnly } = fileFilter;
  const today = useLocalDay(modified !== "any");
  const candidates = useMemo(
    () => filterFileMetadata(files, { modified, pinnedOnly }, today),
    [files, modified, pinnedOnly, today]
  );
  const matches = useMemo(() => {
    if (!types.length) return candidates;
    const accepts = fileTypeMatcher(types);
    return candidates.filter((file) => accepts(file.id));
  }, [candidates, types]);
  const inScope = useCallback(
    (file: { folderId?: string | null }) =>
      !selectedFolderId || inFolder(file.folderId, selectedFolderId, includeChildren),
    [selectedFolderId, includeChildren]
  );
  // Explicit navigation can reveal one otherwise hidden file without changing the saved filter.
  // Changing the folder, filter or active document cancels the exception permanently.
  const selected = useNoteStore((s) => s.selectedNoteId);
  const request = useViewStore((s) => s.folderRevealRequest);
  const focusFolder = useViewStore((s) => s.focusRevealedFolder);
  const [reveal, setReveal] = useState({
    request,
    id: null as string | null,
    fileFilter,
    selectedFolderId,
    workspacePath
  });
  if (request !== reveal.request) {
    setReveal({ request, id: focusFolder ? null : selected, fileFilter, selectedFolderId, workspacePath });
  } else if (
    reveal.id &&
    (selected !== reveal.id ||
      fileFilter !== reveal.fileFilter ||
      workspacePath !== reveal.workspacePath ||
      selectedFolderId !== reveal.selectedFolderId)
  ) {
    setReveal({ ...reveal, id: null });
  }
  const extra = useMemo(() => {
    if (!reveal.id || matches.some((file) => file.id === reveal.id)) return;
    return files.find((file) => file.id === reveal.id && inScope(file));
  }, [reveal.id, files, matches, inScope]);
  const notes = useMemo(() => (extra ? [...matches, extra] : matches), [matches, extra]);
  // 菜单打开时才统计当前目录内可用的类型，计数保留置顶、时间条件，不受已勾选类型影响。
  const getTypeCounts = useCallback(
    () => countFileTypes(selectedFolderId ? candidates.filter(inScope) : candidates),
    [candidates, selectedFolderId, inScope]
  );
  const formattedNotes = useMemo(() => {
    const filteredNotes = selectedFolderId ? notes.filter(inScope) : notes;
    return sortWorkspaceFiles(filteredNotes, fileSort).map((note) => ({
      id: note.id,
      title: note.title,
      filePath: note.filePath,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      isPinned: note.isPinned
    }));
  }, [notes, selectedFolderId, inScope, fileSort]);

  // 单次遍历建立计数，避免每个文件夹都重新扫描全部笔记（O(F*N)）。
  const foldersWithCount = useMemo(() => {
    const direct = new Map<string, number>();
    for (const note of notes) {
      if (note.folderId) direct.set(note.folderId, (direct.get(note.folderId) ?? 0) + 1);
    }
    const noteCounts = new Map(direct);
    if (includeChildren) {
      for (const [id, count] of direct) {
        for (let parent = parentFolderId(id); parent; parent = parentFolderId(parent)) {
          noteCounts.set(parent, (noteCounts.get(parent) ?? 0) + count);
        }
      }
    }

    return folders.map((folder) => ({
      ...folder,
      noteCount: noteCounts.get(folder.id) ?? 0
    }));
  }, [folders, notes, includeChildren]);

  const hiddenCount = useMemo(
    () =>
      formattedNotes.length === 0 && files.length > notes.length
        ? files.reduce((sum, file) => sum + Number(inScope(file)), 0)
        : 0,
    [files, formattedNotes.length, notes.length, inScope]
  );

  return {
    fileSort,
    setFileSort,
    fileFilter,
    setFileFilter: (filter: FileFilter) => setFileFilter(workspacePath, filter),
    getTypeCounts,
    hiddenCount,
    temporaryId: extra?.id,
    totalNoteCount: notes.length,
    formattedNotes,
    foldersWithCount
  };
}
