import { isAttachment, isReadOnlyFile } from "@shared/workspace-files";
import { useNoteStore, useGitHubSettingsStore, useWorkspaceStore } from "@/stores";
import { resolveNoteAbsolutePath, resolveNoteRelativePath } from "@/lib/workspace-paths";
import { useNoteExport } from "@/features/export";
import type { NoteExportActions } from "@/features/export/components/note-export-menu";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { shellIpc, fileIpc, githubIpc, configIpc } from "@/ipc";
import { exportIpc } from "@/ipc/export";
import { getGitHubIssueNumberForRepository, upsertGitHubMetadata } from "@/lib/github-metadata";
import { uploadMarkdownAssets } from "@/lib/github-assets";
import { clearDebouncedSave, clearPendingSave } from "@/stores/note-store/persistence";
import { beginPublishing, isEditingBlocked, waitForFileOperations } from "@/stores/note-store/operation-guard";

export interface NoteHandlers {
  handleCreateNote: () => void;
  handleShowNoteInExplorer: (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => Promise<void>;
  handleDeleteNote: (
    note: { id: string; title: string; updatedAt?: string; isPinned?: boolean },
    options?: { skipConfirm?: boolean }
  ) => Promise<void>;
  handleRenameNote: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  handleDuplicateNote: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => Promise<void>;
  handleTogglePinNote: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => Promise<void>;
  exportActions: NoteExportActions;
  handlePushToGitHub: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => Promise<void>;
  handleCopyNoteRelativePath: (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => Promise<void>;
  handleCopyNoteAbsolutePath: (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => Promise<void>;
  handleCopyNotesRelativePaths: (noteIds: string[]) => Promise<void>;
  handleCopyNotesAbsolutePaths: (noteIds: string[]) => Promise<void>;
}

interface UseNoteHandlersProps {
  onOpenRenameDialog: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onOpenCreateNoteDialog: () => void;
}

/**
 * 笔记操作 Hook
 * 处理所有笔记相关的操作
 */
export function useNoteHandlers({ onOpenRenameDialog, onOpenCreateNoteDialog }: UseNoteHandlersProps): NoteHandlers {
  const { t } = useTranslation("note");
  const notes = useNoteStore((state) => state.notes);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const deleteNote = useNoteStore((state) => state.deleteNote);
  const duplicateNote = useNoteStore((state) => state.duplicateNote);
  const togglePinNote = useNoteStore((state) => state.togglePinNote);
  const githubStore = useGitHubSettingsStore;
  const isCurrentWorkspace = () => {
    const current = useWorkspaceStore.getState();
    return !current.isLoading && current.workspacePath === workspacePath;
  };

  // 使用导出 hook
  const { exportNote, copyFullText, copyToWechat, isCopyingFullText } = useNoteExport();

  // 处理新建笔记 - 打开对话框
  const handleCreateNote = () => {
    if (!isCurrentWorkspace()) return;
    onOpenCreateNoteDialog();
  };

  // 在文件管理器中显示笔记
  const handleShowNoteInExplorer = async (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => {
    // 从 store 中获取完整的笔记信息（包含 filePath）
    const fullNote = notes.find((n) => n.id === note.id);
    if (fullNote?.filePath) {
      try {
        await shellIpc.showItemInFolder(fullNote.filePath);
      } catch {
        toast.error(t("errors.showInExplorerFailed"));
      }
    }
  };

  // 删除笔记 - 直接删除
  const handleDeleteNote = async (
    note: { id: string; title: string; updatedAt?: string; isPinned?: boolean },
    options?: { skipConfirm?: boolean }
  ) => {
    if (!isCurrentWorkspace()) return;
    const fullNote = useNoteStore.getState().notes.find((n) => n.id === note.id);
    if (!fullNote?.filePath) return;
    const target = resolveNoteRelativePath(fullNote, workspacePath) ?? note.title;
    if (!options?.skipConfirm && !window.confirm(t("confirmDeleteNote", { title: target }))) return;

    try {
      if (!isReadOnlyFile(note.id) && !fullNote.deferred) {
        clearDebouncedSave(note.id);
        const noteStore = useNoteStore.getState();
        await noteStore.saveNoteToFileSystem(
          note.id,
          noteStore.selectedNoteId === note.id ? noteStore.editorContent : fullNote.content
        );
        if (!isCurrentWorkspace()) return;
      }
      await fileIpc.delete(fullNote.filePath);
      if (!isCurrentWorkspace()) return;
      deleteNote(note.id);
      if (!isReadOnlyFile(note.id)) clearPendingSave(note.id, fullNote.filePath);
      if (isAttachment(note.id)) return;
      if (workspacePath) {
        const pinnedNoteIds = useNoteStore
          .getState()
          .notes.filter((item) => item.isPinned)
          .map((item) => item.id);
        await configIpc.setPinnedNotes(workspacePath, pinnedNoteIds).catch(() => {});
      }
    } catch {
      toast.error(t("errors.deleteNoteFailed"));
    }
  };

  // 重命名笔记 - 打开对话框
  const handleRenameNote = (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => {
    if (!isCurrentWorkspace()) return;
    onOpenRenameDialog(note);
  };

  // 复制笔记
  const handleDuplicateNote = async (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => {
    if (!isCurrentWorkspace()) return;
    await duplicateNote(note.id).catch(() => {});
  };

  // 切换置顶状态
  const handleTogglePinNote = async (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => {
    if (!isCurrentWorkspace()) return;
    await togglePinNote(note.id).catch(() => {});
  };

  const handleExportAction: NoteExportActions["run"] = async (noteId, action) => {
    if (!isCurrentWorkspace()) return;
    const state = useNoteStore.getState();
    let storedNote = state.notes.find((note) => note.id === noteId);
    if (storedNote?.deferred) storedNote = await state.ensureNoteLoaded(noteId);
    if (!storedNote || isAttachment(noteId) || !isCurrentWorkspace()) return;
    const current = useNoteStore.getState();
    const note = current.selectedNoteId === noteId ? { ...storedNote, content: current.editorContent } : storedNote;

    switch (action) {
      case "copyFullText":
        return copyFullText(note);
      case "copyToWechat":
        return copyToWechat(note);
      default:
        return exportNote(note, action);
    }
  };

  const writePathsToClipboard = async (lines: string[]) => {
    const text = lines.join("\n");
    if (!text) {
      toast.error(t("errors.copyPathFailed"));
      return;
    }
    try {
      await exportIpc.copyTextToClipboard(text);
      toast.success(lines.length > 1 ? t("pathCopied.multiple", { count: lines.length }) : t("pathCopied.single"));
    } catch {
      toast.error(t("errors.copyPathFailed"));
    }
  };

  const handleCopyNoteRelativePath = async (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => {
    const fullNote = notes.find((n) => n.id === note.id);
    if (!fullNote) return;
    const rel = resolveNoteRelativePath(fullNote, workspacePath);
    if (rel === null) {
      toast.error(t("errors.copyPathFailed"));
      return;
    }
    await writePathsToClipboard([rel]);
  };

  const handleCopyNoteAbsolutePath = async (note: {
    id: string;
    title: string;
    updatedAt?: string;
    isPinned?: boolean;
  }) => {
    const fullNote = notes.find((n) => n.id === note.id);
    if (!fullNote) return;
    const abs = resolveNoteAbsolutePath(fullNote, workspacePath);
    if (!abs) {
      toast.error(t("errors.copyPathFailed"));
      return;
    }
    await writePathsToClipboard([abs]);
  };

  const handleCopyNotesRelativePaths = async (noteIds: string[]) => {
    const lines = noteIds
      .map((id) => notes.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => resolveNoteRelativePath(n, workspacePath))
      .filter((line): line is string => line !== null);
    await writePathsToClipboard(lines);
  };

  const handleCopyNotesAbsolutePaths = async (noteIds: string[]) => {
    const lines = noteIds
      .map((id) => notes.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => resolveNoteAbsolutePath(n, workspacePath))
      .filter((line): line is string => !!line);
    await writePathsToClipboard(lines);
  };

  const handlePushToGitHub = async (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => {
    if (!isCurrentWorkspace() || isEditingBlocked()) return;
    const sourceWorkspacePath = useWorkspaceStore.getState().workspacePath;
    let fullNote = useNoteStore.getState().notes.find((n) => n.id === note.id);
    if (fullNote?.deferred) fullNote = await useNoteStore.getState().ensureNoteLoaded(note.id);
    if (!isCurrentWorkspace() || isEditingBlocked()) return;
    if (!sourceWorkspacePath || !fullNote?.filePath || !fullNote.fileName || isAttachment(note.id)) return;

    const finishPublishing = beginPublishing(sourceWorkspacePath, fullNote.filePath);
    if (!finishPublishing) {
      toast.error(t("github.publishInProgress"));
      return;
    }
    let publicationId: string | undefined;
    try {
      const githubState = githubStore.getState();
      if (!githubState.isLoaded) {
        await githubState.load();
      }

      const { owner, repo, activeProjectKey } = githubStore.getState();
      const currentConfig = { owner, repo, projectKey: activeProjectKey };
      if (!currentConfig.projectKey || !currentConfig.owner || !currentConfig.repo) {
        toast.error(t("errors.githubConfigMissing"));
        return;
      }

      const title = fullNote.fileName.replace(/\.(?:md|markdown)$/i, "");
      let body = fullNote.content;

      if (/!\[|\]\(|<img[\s/>]/i.test(body)) {
        const { collectLocalMarkdownAssets, replaceMarkdownAssetUrls } = await import("@/lib/markdown-assets");
        const assets = collectLocalMarkdownAssets(body, fullNote.filePath, sourceWorkspacePath);
        if (assets.length) {
          const { replacements, skipped, uploaded } = await uploadMarkdownAssets({
            assets,
            projectKey: currentConfig.projectKey,
            owner: currentConfig.owner,
            repo: currentConfig.repo,
            token: "",
            noteId: fullNote.id
          });
          body = replaceMarkdownAssetUrls(body, assets, replacements);
          if (uploaded.length > 0) {
            toast.success(t("github.assetsUploaded", { count: uploaded.length }));
          }
          if (skipped.length > 0) {
            toast.error(t("errors.githubAssetsSkipped", { count: skipped.length }));
            return;
          }
        }
      }

      const result = await githubIpc.pushIssue({
        projectKey: currentConfig.projectKey,
        owner: currentConfig.owner,
        repo: currentConfig.repo,
        token: "",
        title,
        body,
        sourcePath: fullNote.filePath,
        issueNumber: getGitHubIssueNumberForRepository(fullNote.github, currentConfig.owner, currentConfig.repo)
      });
      publicationId = result.publicationId;

      // 发布期间仍可输入或切换工作区，只把返回元数据合并到同一文件的最新正文。
      await waitForFileOperations();
      const currentState = useNoteStore.getState();
      const currentNote = currentState.notes.find(
        (item) => item.id === fullNote.id && item.filePath === fullNote.filePath
      );
      if (currentNote && useWorkspaceStore.getState().workspacePath === sourceWorkspacePath) {
        const nextContent = upsertGitHubMetadata(currentNote.content, {
          issueNumber: result.issueNumber,
          issueUrl: result.issueUrl
        });
        if (nextContent !== currentNote.content) {
          currentState.updateNoteContentById(currentNote.id, nextContent);
        }
        await currentState.saveNoteToFileSystem(currentNote.id, nextContent, currentNote.filePath);
      }

      toast.success(t("github.pushSuccess", { url: result.issueUrl }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(t("errors.githubPushFailed", { message }));
    } finally {
      try {
        if (publicationId) await githubIpc.releasePublication(publicationId);
      } catch (error) {
        toast.error(t("errors.githubPushFailed", { message: error instanceof Error ? error.message : String(error) }));
      } finally {
        finishPublishing();
      }
    }
  };

  return {
    handleCreateNote,
    handleShowNoteInExplorer,
    handleDeleteNote,
    handleRenameNote,
    handleDuplicateNote,
    handleTogglePinNote,
    exportActions: { run: handleExportAction, isCopyingFullText },
    handlePushToGitHub,
    handleCopyNoteRelativePath,
    handleCopyNoteAbsolutePath,
    handleCopyNotesRelativePaths,
    handleCopyNotesAbsolutePaths
  };
}
