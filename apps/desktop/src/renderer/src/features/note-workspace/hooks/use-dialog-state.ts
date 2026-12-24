import { useEffect, useState } from "react";
import { useWorkspaceStore } from "@/stores/use-workspace-store";

/**
 * Dialog 状态管理 Hook
 */
export function useDialogState() {
  const [createFolderParent, setCreateFolderParent] = useState<string | null>(null);
  const [showCreateFolderDialog, setShowCreateFolderDialog] = useState(false);
  const [showCreateNoteDialog, setShowCreateNoteDialog] = useState(false);
  const [showRssImportDialog, setShowRssImportDialog] = useState(false);
  const [showUrlCreateDialog, setShowUrlCreateDialog] = useState(false);
  const [showRenameNoteDialog, setShowRenameNoteDialog] = useState(false);
  const [showRenameFolderDialog, setShowRenameFolderDialog] = useState(false);
  const [noteToRename, setNoteToRename] = useState<{
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  } | null>(null);
  const [folderToRename, setFolderToRename] = useState<{
    id: string;
    name: string;
    noteCount?: number;
  } | null>(null);

  useEffect(
    () =>
      useWorkspaceStore.subscribe((current, previous) => {
        if (current.workspacePath === previous.workspacePath) return;
        setShowCreateFolderDialog(false);
        setShowCreateNoteDialog(false);
        setShowRssImportDialog(false);
        setShowUrlCreateDialog(false);
        setShowRenameNoteDialog(false);
        setShowRenameFolderDialog(false);
        setNoteToRename(null);
        setFolderToRename(null);
      }),
    []
  );

  return {
    // 创建文件夹对话框
    showCreateFolderDialog,
    createFolderParent,
    openCreateFolderDialog: (parent?: string) => {
      setCreateFolderParent(parent ?? null);
      setShowCreateFolderDialog(true);
    },
    closeCreateFolderDialog: () => setShowCreateFolderDialog(false),

    // 创建笔记对话框
    showCreateNoteDialog,
    openCreateNoteDialog: () => setShowCreateNoteDialog(true),
    closeCreateNoteDialog: () => setShowCreateNoteDialog(false),

    // RSS 导入对话框
    showRssImportDialog,
    openRssImportDialog: () => setShowRssImportDialog(true),
    closeRssImportDialog: () => setShowRssImportDialog(false),

    // URL 创建笔记对话框
    showUrlCreateDialog,
    openUrlCreateDialog: () => setShowUrlCreateDialog(true),
    closeUrlCreateDialog: () => setShowUrlCreateDialog(false),

    // 重命名笔记对话框
    showRenameNoteDialog,
    noteToRename,
    openRenameNoteDialog: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => {
      setNoteToRename(note);
      setShowRenameNoteDialog(true);
    },
    closeRenameNoteDialog: () => {
      setShowRenameNoteDialog(false);
      setNoteToRename(null);
    },

    // 重命名文件夹对话框
    showRenameFolderDialog,
    folderToRename,
    openRenameFolderDialog: (folder: { id: string; name: string; noteCount?: number }) => {
      setFolderToRename(folder);
      setShowRenameFolderDialog(true);
    },
    closeRenameFolderDialog: () => {
      setShowRenameFolderDialog(false);
      setFolderToRename(null);
    }
  };
}
