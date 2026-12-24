import { isAttachment } from "@shared/workspace-files";
import { captureNoteLoadSnapshot, scanNoteWorkspace } from "@/stores/note-store/loaders";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { InputDialog } from "@/components/input-dialog";
import { useNoteStore, useFolderStore, useWorkspaceStore } from "@/stores";
import { watcherIpc, rssIpc, urlIpc } from "@/ipc";

interface NoteDialogsProps {
  onOpenNote: (noteId: string) => void;

  // 创建文件夹
  showCreateFolderDialog: boolean;
  createFolderParent?: string | null;
  onCloseCreateFolderDialog: () => void;

  // 创建笔记
  showCreateNoteDialog: boolean;
  onCloseCreateNoteDialog: () => void;

  // RSS 导入
  showRssImportDialog: boolean;
  onCloseRssImportDialog: () => void;

  // URL 创建笔记
  showUrlCreateDialog: boolean;
  onCloseUrlCreateDialog: () => void;

  // 重命名笔记
  showRenameNoteDialog: boolean;
  noteToRename: { id: string; title: string; updatedAt?: string; isPinned?: boolean } | null;
  onCloseRenameNoteDialog: () => void;

  // 重命名文件夹
  showRenameFolderDialog: boolean;
  folderToRename: { id: string; name: string; noteCount?: number } | null;
  onCloseRenameFolderDialog: () => void;
}

/**
 * 笔记对话框组件
 * 包含：创建文件夹、创建笔记、重命名文件夹、重命名笔记
 */
export function NoteDialogs({
  onOpenNote,
  showCreateFolderDialog,
  createFolderParent,
  onCloseCreateFolderDialog,
  showCreateNoteDialog,
  onCloseCreateNoteDialog,
  showRssImportDialog,
  onCloseRssImportDialog,
  showUrlCreateDialog,
  onCloseUrlCreateDialog,
  showRenameNoteDialog,
  noteToRename,
  onCloseRenameNoteDialog,
  showRenameFolderDialog,
  folderToRename,
  onCloseRenameFolderDialog
}: NoteDialogsProps) {
  const { t } = useTranslation("note");
  const createFolder = useFolderStore((state) => state.createFolder);
  const setFolders = useFolderStore((state) => state.setFolders);
  const selectFolder = useFolderStore((state) => state.selectFolder);
  const createNote = useNoteStore((state) => state.createNote);
  const selectedFolderId = useFolderStore((state) => state.selectedFolderId);
  const renameNote = useNoteStore((state) => state.renameNote);
  const renameFolder = useFolderStore((state) => state.renameFolder);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const workspaceRevision = useWorkspaceStore((state) => state.revision);
  const loadFromFileSystem = useNoteStore((state) => state.loadFromFileSystem);
  const isCurrentWorkspace = () => {
    const current = useWorkspaceStore.getState();
    return !current.isLoading && current.workspacePath === workspacePath && current.revision === workspaceRevision;
  };

  // 确认创建文件夹
  const handleConfirmCreateFolder = async (folderName: string) => {
    if (!isCurrentWorkspace()) return;
    await createFolder(folderName, createFolderParent);
  };

  // 确认创建笔记
  const handleConfirmCreateNote = async (noteTitle: string) => {
    if (!isCurrentWorkspace()) return;
    const noteId = await createNote(selectedFolderId || undefined, noteTitle || undefined);
    if (noteId && isCurrentWorkspace()) onOpenNote(noteId);
  };

  const handleConfirmRssImport = async (url: string) => {
    if (!isCurrentWorkspace()) return;
    if (!workspacePath) {
      toast.error(t("rss.noWorkspace"));
      return;
    }

    const toastId = "rss-import";
    toast.loading(t("rss.importing"), { id: toastId });

    try {
      await watcherIpc.pause(workspacePath);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const result = await rssIpc.import(url, workspacePath);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const beforeScan = captureNoteLoadSnapshot(useNoteStore.getState);
      const data = await scanNoteWorkspace(workspacePath, useNoteStore.getState);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      if (!data) throw new Error("Workspace is already open in another window");
      setFolders(data.folders);
      selectFolder(result.folderName);
      await loadFromFileSystem(data, workspacePath, beforeScan);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const firstImportedNote = data.notes.find((note) => note.folderId === result.folderName);
      if (firstImportedNote) onOpenNote(firstImportedNote.id);
      toast.success(t("rss.success"), { id: toastId });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      toast.error(`${t("rss.failed")}: ${errorMessage}`, { id: toastId });
    } finally {
      await watcherIpc.resume(workspacePath);
    }
  };

  // 确认从 URL 创建笔记
  const handleConfirmUrlCreate = async (url: string) => {
    if (!isCurrentWorkspace()) return;
    if (!workspacePath) {
      toast.error(t("url.noWorkspace"));
      return;
    }

    const toastId = "url-create";
    toast.loading(t("url.creating"), { id: toastId });

    try {
      await watcherIpc.pause(workspacePath);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const selectedFolderId = useFolderStore.getState().selectedFolderId;
      const result = await urlIpc.createNote(url, workspacePath, selectedFolderId || undefined);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const beforeScan = captureNoteLoadSnapshot(useNoteStore.getState);
      const data = await scanNoteWorkspace(workspacePath, useNoteStore.getState);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      if (!data) throw new Error("Workspace is already open in another window");
      setFolders(data.folders);
      await loadFromFileSystem(data, workspacePath, beforeScan);
      if (!isCurrentWorkspace()) {
        toast.dismiss(toastId);
        return;
      }
      const importedNote = data.notes.find(
        (note) => note.id === result.noteId || note.id.replace(/\.(?:md|markdown)$/i, "") === result.noteId
      );
      if (importedNote) onOpenNote(importedNote.id);
      toast.success(t("url.success"), { id: toastId });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      toast.error(`${t("url.failed")}: ${errorMessage}`, { id: toastId });
    } finally {
      await watcherIpc.resume(workspacePath);
    }
  };

  const renamingFile = !!noteToRename && isAttachment(noteToRename.id);
  const initialTitle = renamingFile ? noteToRename.title.replace(/\.[^.]+$/, "") : noteToRename?.title;

  // 确认重命名笔记
  const handleConfirmRenameNote = async (newTitle: string) => {
    if (!isCurrentWorkspace()) return;
    if (!noteToRename || !newTitle || newTitle === initialTitle) return;

    await renameNote(noteToRename.id, newTitle).catch(() => {});
    onCloseRenameNoteDialog();
  };

  // 确认重命名文件夹
  const handleConfirmRenameFolder = async (newName: string) => {
    if (!isCurrentWorkspace()) return;
    if (!folderToRename || !newName || newName === folderToRename.name) return;

    await renameFolder(folderToRename.id, newName).catch(() => {});
    onCloseRenameFolderDialog();
  };

  return (
    <>
      {/* 新建文件夹对话框 */}
      <InputDialog
        open={showCreateFolderDialog}
        onOpenChange={onCloseCreateFolderDialog}
        title={t("dialog.createFolder.title")}
        description={
          createFolderParent
            ? t("dialog.createFolder.inside", { parent: createFolderParent })
            : t("dialog.createFolder.description")
        }
        placeholder={t("dialog.createFolder.placeholder")}
        allowEmpty
        onConfirm={handleConfirmCreateFolder}
      />

      {/* 新建笔记对话框 */}
      <InputDialog
        open={showCreateNoteDialog}
        onOpenChange={onCloseCreateNoteDialog}
        title={t("dialog.createNote.title")}
        description={t("dialog.createNote.description")}
        placeholder={t("dialog.createNote.placeholder")}
        allowEmpty
        onConfirm={handleConfirmCreateNote}
      />

      {/* RSS 导入对话框 */}
      <InputDialog
        open={showRssImportDialog}
        onOpenChange={onCloseRssImportDialog}
        title={t("dialog.importRss.title")}
        description={t("dialog.importRss.description")}
        placeholder={t("dialog.importRss.placeholder")}
        onConfirm={handleConfirmRssImport}
      />

      {/* URL 创建笔记对话框 */}
      <InputDialog
        open={showUrlCreateDialog}
        onOpenChange={onCloseUrlCreateDialog}
        title={t("dialog.createFromUrl.title")}
        description={t("dialog.createFromUrl.description")}
        placeholder={t("dialog.createFromUrl.placeholder")}
        onConfirm={handleConfirmUrlCreate}
      />

      {/* 重命名文件夹对话框 */}
      <InputDialog
        open={showRenameFolderDialog}
        onOpenChange={onCloseRenameFolderDialog}
        title={t("dialog.renameFolder.title")}
        description={t("dialog.renameFolder.description")}
        placeholder={t("dialog.renameFolder.placeholder")}
        defaultValue={folderToRename?.name}
        onConfirm={handleConfirmRenameFolder}
      />

      {/* 重命名笔记对话框 */}
      <InputDialog
        open={showRenameNoteDialog}
        onOpenChange={onCloseRenameNoteDialog}
        title={t(renamingFile ? "dialog.renameFile.title" : "dialog.renameNote.title")}
        description={t(renamingFile ? "dialog.renameFile.description" : "dialog.renameNote.description")}
        placeholder={t(renamingFile ? "dialog.renameFile.placeholder" : "dialog.renameNote.placeholder")}
        defaultValue={initialTitle}
        onConfirm={handleConfirmRenameNote}
      />
    </>
  );
}
