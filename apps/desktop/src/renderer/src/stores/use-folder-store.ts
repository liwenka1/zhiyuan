import { isReadOnlyFile, isAttachment } from "@shared/workspace-files";
import { beginFileOperation, isEditingBlocked, isPublishingPath } from "./note-store/operation-guard";
import { create, type StateCreator } from "zustand";
import { keepOnHotReload } from "./hot-state";
import { produce } from "immer";
import { MAX_WORKSPACE_DEPTH } from "@shared/workspace-policy";
import { getWorkspaceEntryName, inFolder, joinWorkspacePath, parentFolderId } from "@/lib/workspace-paths";
import { Folder } from "@/types";
import { useWorkspaceStore } from "./use-workspace-store";
import { useViewStore } from "./use-view-store";
import { folderIpc, configIpc, watcherIpc, fileIpc } from "@/ipc";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { useNoteStore } from "./note-store";
import { setLastSavedContent } from "./note-store/persistence";
import { saveNoteBeforePathChange } from "./note-store/path-change-persistence";
import { parseGitHubMetadata } from "@/lib/github-metadata";
import { isValidWorkspaceFolderName } from "@shared";

interface FolderStore {
  // 状态
  folders: Folder[];
  selectedFolderId: string | null;
  includeChildren: boolean;
  toggleChildren: () => void;

  // 操作方法
  setFolders: (folders: Folder[]) => void;
  selectFolder: (folderId: string | null) => void;
  revealFolder: (folderId: string | null, focus?: boolean) => boolean;
  createFolder: (name: string, parent?: string | null) => Promise<void>;
  deleteFolder: (folderId: string) => void;
  renameFolder: (folderId: string, newName: string, parent?: string | null) => Promise<void>;

  // 文件夹监听处理
  handleFolderAdded: (folderPath: string, fullPath: string) => void;
  handleFolderDeleted: (folderPath: string) => void;
}

const initializeFolders: StateCreator<FolderStore> = (set, get) => ({
  // 初始状态
  folders: [],
  selectedFolderId: null,
  includeChildren: true,
  toggleChildren: () => set((state) => ({ includeChildren: !state.includeChildren })),

  // 操作方法
  setFolders: (folders) =>
    set((state) => ({
      folders,
      selectedFolderId:
        state.selectedFolderId && folders.some((folder) => folder.id === state.selectedFolderId)
          ? state.selectedFolderId
          : null
    })),

  selectFolder: (folderId) => {
    set({
      selectedFolderId: folderId
    });
  },

  revealFolder: (folderId, focus = true) => {
    const workspace = useWorkspaceStore.getState();
    const view = useViewStore.getState();
    if (!workspace.workspacePath || workspace.isLoading || isEditingBlocked() || view.isPresentationMode) return false;
    if (folderId !== null && !get().folders.some((folder) => folder.id === folderId)) return false;
    get().selectFolder(folderId);
    view.revealFolderSidebar(focus);
    return true;
  },

  createFolder: async (name, parent = null) => {
    if (useWorkspaceStore.getState().isLoading || isEditingBlocked()) return;
    // 从工作区 store 获取当前工作区路径
    const workspacePath = useWorkspaceStore.getState().workspacePath;

    if (!workspacePath) {
      toast.error(i18n.t("note:errors.noWorkspace"));
      return;
    }

    if (parent && !get().folders.some((item) => item.id === parent)) return;
    // 如果名称为空，使用默认名称
    let folderName = name.trim();
    if (!folderName) {
      const defaultFolderName = i18n.t("note:defaultFolderName");
      const existingFolders = get().folders.filter((item) => parentFolderId(item.id) === parent);
      let maxNum = 0;
      const defaultPattern = new RegExp(`^${defaultFolderName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)$`);
      for (const f of existingFolders) {
        const match = f.name.match(defaultPattern);
        if (match) {
          maxNum = Math.max(maxNum, parseInt(match[1], 10));
        }
      }
      folderName = `${defaultFolderName} ${maxNum + 1}`;
    }

    if (!isValidWorkspaceFolderName(folderName)) {
      toast.error(i18n.t("note:errors.invalidName"));
      return;
    }

    // 检查是否已存在同名文件夹
    const id = parent ? `${parent}/${folderName}` : folderName;
    if (id.split("/").length > MAX_WORKSPACE_DEPTH) {
      toast.error(i18n.t("sidebar:depthLimit", { count: MAX_WORKSPACE_DEPTH }));
      return;
    }
    const existing = get().folders.find((f) => f.id === id);
    if (existing) {
      toast.error(i18n.t("note:errors.folderAlreadyExists"));
      return;
    }

    try {
      const folderPath = joinWorkspacePath(workspacePath, id);

      await watcherIpc.pause(workspacePath);
      try {
        if (!isCurrentWorkspaceReady(workspacePath)) return;
        // 在文件系统中创建文件夹
        await folderIpc.create(folderPath);
      } finally {
        await watcherIpc.resume(workspacePath);
      }
      if (!isCurrentWorkspaceReady(workspacePath)) return;

      get().handleFolderAdded(id, folderPath);
      get().revealFolder(id);
    } catch {
      toast.error(i18n.t("note:errors.createFolderFailed"));
    }
  },

  deleteFolder: (folderId) => {
    set(
      produce((draft) => {
        draft.folders = draft.folders.filter((f) => !inFolder(f.id, folderId));
        // 如果删除的是当前选中的文件夹，清空选中状态
        if (inFolder(draft.selectedFolderId, folderId)) {
          draft.selectedFolderId = null;
        }
      })
    );
  },

  renameFolder: async (folderId, newName, parent = parentFolderId(folderId)) => {
    if (useWorkspaceStore.getState().isLoading || isEditingBlocked()) return;
    const workspacePath = useWorkspaceStore.getState().workspacePath;
    const folder = get().folders.find((f) => f.id === folderId);

    if (!workspacePath || !folder?.path) {
      toast.error(i18n.t("note:errors.noWorkspace"));
      return;
    }

    let didPause = false;
    let releaseOperation: (() => void) | null = null;
    try {
      const normalizedName = newName.trim();
      if (!isValidWorkspaceFolderName(normalizedName)) {
        toast.error(i18n.t("note:errors.invalidName"));
        return;
      }
      if (parent && (inFolder(parent, folderId) || !get().folders.some((item) => item.id === parent))) return;
      const newFolderId = parent ? `${parent}/${normalizedName}` : normalizedName;
      if (newFolderId === folderId) return;
      const delta = newFolderId.split("/").length - folderId.split("/").length;
      if (
        delta > 0 &&
        get().folders.some(
          (item) => inFolder(item.id, folderId) && item.id.split("/").length + delta > MAX_WORKSPACE_DEPTH
        )
      ) {
        toast.error(i18n.t("sidebar:depthLimit", { count: MAX_WORKSPACE_DEPTH }));
        return;
      }
      if (get().folders.some((item) => item.id === newFolderId)) {
        toast.error(i18n.t("note:errors.folderAlreadyExists"));
        return;
      }
      // 构建新的文件夹路径
      const separator = workspacePath.includes("\\") ? "\\" : "/";
      const newFolderPath = joinWorkspacePath(workspacePath, newFolderId);
      const oldFolderPathPrefix = `${folder.path}${separator}`;
      const newFolderPathPrefix = `${newFolderPath}${separator}`;
      const oldNotePrefix = `${folderId}/`;
      const newNotePrefix = `${newFolderId}/`;
      releaseOperation = beginFileOperation({ workspacePath, path: folder.path, includeDescendants: true });
      if (!releaseOperation) {
        if (isPublishingPath(workspacePath, folder.path, true)) toast.error(i18n.t("note:github.publishInProgress"));
        return;
      }
      const notes = useNoteStore.getState().notes;
      const affectedNotes = notes.filter((note) => note.filePath?.startsWith(oldFolderPathPrefix));
      const savedContents = new Map<string, string>();
      for (const note of affectedNotes) {
        if (!isCurrentWorkspaceReady(workspacePath)) return;
        const savedContent = await saveNoteBeforePathChange(useNoteStore.getState, note.id, { notes, note });
        if (savedContent !== undefined) savedContents.set(note.id, savedContent);
      }
      if (!isCurrentWorkspaceReady(workspacePath)) return;

      await watcherIpc.pause(workspacePath);
      didPause = true;
      if (!isCurrentWorkspaceReady(workspacePath)) return;

      // 在文件系统中重命名文件夹
      await folderIpc.rename(folder.path, newFolderPath);
      if (!isCurrentWorkspaceReady(workspacePath)) return;

      // 更新 store 中的文件夹信息
      set(
        produce((draft) => {
          const renameFolderId = (id: string) =>
            id === folderId || id.startsWith(oldNotePrefix) ? `${newFolderId}${id.slice(folderId.length)}` : id;
          draft.folders = draft.folders.map((item) => {
            if (item.id !== folderId && !item.id.startsWith(oldNotePrefix)) return item;
            return {
              ...item,
              id: renameFolderId(item.id),
              name: item.id === folderId ? normalizedName : item.name,
              path:
                item.id === folderId
                  ? newFolderPath
                  : item.path?.startsWith(oldFolderPathPrefix)
                    ? `${newFolderPathPrefix}${item.path.slice(oldFolderPathPrefix.length)}`
                    : item.path,
              updatedAt: new Date().toISOString()
            };
          });

          // 如果重命名的是当前选中的文件夹，更新选中状态
          if (draft.selectedFolderId) draft.selectedFolderId = renameFolderId(draft.selectedFolderId);
        })
      );

      useNoteStore.setState((state) => {
        const renameNoteId = (noteId: string) =>
          noteId.startsWith(oldNotePrefix) ? `${newNotePrefix}${noteId.slice(oldNotePrefix.length)}` : noteId;

        return {
          notes: state.notes.map((note) => {
            if (note.folderId !== folderId && !note.folderId?.startsWith(oldNotePrefix)) return note;

            return {
              ...note,
              id: renameNoteId(note.id),
              filePath: note.filePath?.startsWith(oldFolderPathPrefix)
                ? `${newFolderPathPrefix}${note.filePath.slice(oldFolderPathPrefix.length)}`
                : note.filePath,
              folderId:
                note.folderId === folderId
                  ? newFolderId
                  : `${newNotePrefix}${note.folderId?.slice(oldNotePrefix.length) || ""}`,
              updatedAt: new Date().toISOString()
            };
          }),
          openNoteIds: state.openNoteIds.map(renameNoteId),
          playingNoteIds: state.playingNoteIds.map(renameNoteId),
          selectedNoteId: state.selectedNoteId ? renameNoteId(state.selectedNoteId) : state.selectedNoteId,
          savingNoteIds: new Set(Array.from(state.savingNoteIds).map(renameNoteId))
        };
      });

      for (const [noteId, content] of savedContents) {
        setLastSavedContent(`${newNotePrefix}${noteId.slice(oldNotePrefix.length)}`, content);
      }

      const pinnedNoteIds = useNoteStore
        .getState()
        .notes.filter((note) => note.isPinned)
        .map((note) => note.id);
      await configIpc.setPinnedNotes(workspacePath, pinnedNoteIds);

      const movedNotes = useNoteStore
        .getState()
        .notes.filter(
          (note) => !note.deferred && !isReadOnlyFile(note.id) && note.filePath?.startsWith(newFolderPathPrefix)
        );
      const reads: PromiseSettledResult<Awaited<ReturnType<typeof fileIpc.read>>>[] = [];
      for (let start = 0; start < movedNotes.length; start += 24) {
        if (!isCurrentWorkspaceReady(workspacePath)) return;
        reads.push(
          ...(await Promise.allSettled(movedNotes.slice(start, start + 24).map((note) => fileIpc.read(note.filePath!))))
        );
      }
      if (!isCurrentWorkspaceReady(workspacePath)) return;
      const contents = new Map<string, string>();
      reads.forEach((result, index) => {
        if (result.status === "fulfilled") contents.set(movedNotes[index].id, result.value.content);
      });
      useNoteStore.setState((state) => ({
        notes: state.notes.map((note) => {
          const content = contents.get(note.id);
          if (content === undefined) return note;
          return { ...note, content, github: isAttachment(note.id) ? undefined : parseGitHubMetadata(content) };
        }),
        editorContent: (state.selectedNoteId && contents.get(state.selectedNoteId)) ?? state.editorContent
      }));
      contents.forEach((content, noteId) => setLastSavedContent(noteId, content));
      const failedRead = reads.find((result) => result.status === "rejected");
      if (failedRead?.status === "rejected") throw failedRead.reason;
    } catch (error) {
      toast.error(i18n.t("note:errors.renameFolderFailed"));
      throw error;
    } finally {
      try {
        if (didPause) await watcherIpc.resume(workspacePath);
      } finally {
        releaseOperation?.();
      }
    }
  },

  // 处理外部添加的文件夹
  handleFolderAdded: (folderPath, fullPath) => {
    // 检查是否已存在（避免重复添加）
    const existingFolder = get().folders.find((f) => f.id === folderPath);
    if (existingFolder) return;

    // 创建新文件夹对象
    const newFolder: Folder = {
      id: folderPath,
      name: getWorkspaceEntryName(folderPath),
      path: fullPath,
      noteCount: 0,
      isRss: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // 添加到文件夹列表
    set(
      produce((draft) => {
        draft.folders.push(newFolder);
      })
    );
  },

  // 处理外部删除的文件夹
  handleFolderDeleted: (folderPath) => get().deleteFolder(folderPath)
});

export const useFolderStore = keepOnHotReload(import.meta.hot?.data, "folders", () => create(initializeFolders));

function isCurrentWorkspaceReady(workspacePath: string): boolean {
  const current = useWorkspaceStore.getState();
  return !current.isLoading && current.workspacePath === workspacePath;
}
