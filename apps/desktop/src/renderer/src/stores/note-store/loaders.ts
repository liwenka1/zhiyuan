import { isReadOnlyFile, isAttachment } from "@shared/workspace-files";
import type { NoteLoadSnapshot, NoteStoreGet, NoteStoreSet } from "./types";
import type { Note } from "@/types";
import { parseGitHubMetadata } from "@/lib/github-metadata";
import { useWorkspaceStore } from "../use-workspace-store";
import { configIpc, fileIpc, workspaceIpc } from "@/ipc";
import { getWorkspaceRelativePath } from "@/lib/workspace-paths";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { getLastSavedContent, hasPendingSave, setLastSavedContent } from "./persistence";

// Subsequent scans refresh already opened documents. Never transfer bodies from the previous workspace.
export function scanNoteWorkspace(workspacePath: string, get: NoteStoreGet) {
  const eagerIds = get()
    .notes.filter(
      (note) =>
        !note.deferred &&
        !isReadOnlyFile(note.id) &&
        note.filePath &&
        getWorkspaceRelativePath(workspacePath, note.filePath) === note.id
    )
    .map((note) => note.id);
  return eagerIds.length ? workspaceIpc.scan(workspacePath, eagerIds) : workspaceIpc.scan(workspacePath);
}

function hasLocalEdits(note: Note, content: string): boolean {
  if (note.deferred) return false;
  const lastSavedContent = getLastSavedContent(note.id);
  return Boolean(
    (note.filePath && hasPendingSave(note.filePath)) || (lastSavedContent !== undefined && content !== lastSavedContent)
  );
}

function shouldPreserveContent(
  note: Note,
  content: string,
  initial: NoteLoadSnapshot,
  scanStartedEarlier: boolean
): boolean {
  const original = note.filePath ? initial.get(note.filePath) : undefined;
  return Boolean(
    hasLocalEdits(note, content) ||
    original?.hasEdits ||
    (original
      ? original.content !== content || original.savedContent !== getLastSavedContent(note.id)
      : scanStartedEarlier)
  );
}

// 必须在发出扫描请求之前调用，覆盖扫描与配置读取的整个异步区间。
export function captureNoteLoadSnapshot(get: NoteStoreGet): NoteLoadSnapshot {
  const initial = get();
  const snapshot = new Map<string, { content: string; savedContent?: string; hasEdits: boolean }>();
  for (const note of initial.notes) {
    if (!note.filePath) continue;
    const content = initial.selectedNoteId === note.id ? initial.editorContent : note.content;
    snapshot.set(note.filePath, {
      content,
      savedContent: getLastSavedContent(note.id),
      hasEdits: hasLocalEdits(note, content)
    });
  }
  return snapshot;
}

export function createLoaders(set: NoteStoreSet, get: NoteStoreGet) {
  const pending = new Map<string, { token: NonNullable<Note["deferred"]>; read: Promise<Note | undefined> }>();
  return {
    ensureNoteLoaded: async (noteId: string): Promise<Note | undefined> => {
      const note = get().notes.find((item) => item.id === noteId);
      if (!note?.deferred) return note;
      const { workspacePath, revision, isLoading } = useWorkspaceStore.getState();
      if (!workspacePath || isLoading || !note.filePath) return;
      const token = note.deferred;
      const existing = pending.get(noteId);
      if (existing?.token === token) return existing.read;
      const currentNote = () => {
        const current = useWorkspaceStore.getState();
        if (current.workspacePath !== workspacePath || current.revision !== revision || current.isLoading) return;
        return get().notes.find((item) => item.id === noteId && item.filePath === note.filePath);
      };
      const read = fileIpc
        .read(note.filePath)
        .then(({ content }) => {
          // Watcher delivery, a new scan or a workspace switch may supersede a slow read.
          const current = currentNote();
          if (!current || current.deferred !== token) return current?.deferred ? undefined : current;
          setLastSavedContent(noteId, content);
          set((state) => {
            const target = state.notes.find((item) => item.id === noteId)!;
            delete target.deferred;
            target.content = content;
            if (state.selectedNoteId === noteId) state.editorContent = content;
            delete target.unavailable;
            target.github = isAttachment(noteId) ? undefined : parseGitHubMetadata(content);
          });
          return currentNote();
        })
        .catch(() => {
          if (currentNote()?.deferred === token && isAttachment(noteId)) {
            set((state) => {
              state.notes.find((item) => item.id === noteId)!.unavailable = true;
            });
            return currentNote();
          }
          if (currentNote()?.deferred === token) toast.error(i18n.t("note:errors.readNoteFailed"));
          return undefined;
        })
        .finally(() => {
          if (pending.get(noteId)?.token === token) pending.delete(noteId);
        });
      pending.set(noteId, { token, read });
      return read;
    },

    loadFromFileSystem: async (
      data: { notes: Note[] },
      expectedWorkspacePath?: string,
      beforeScan?: NoteLoadSnapshot
    ) => {
      const workspacePath = useWorkspaceStore.getState().workspacePath;
      if (expectedWorkspacePath && workspacePath !== expectedWorkspacePath) return;
      const initialFileStates = beforeScan ?? captureNoteLoadSnapshot(get);
      let pinnedNoteIds: string[] = [];

      if (workspacePath) {
        pinnedNoteIds = await configIpc.getPinnedNotes(workspacePath).catch(() => [] as string[]);
      }

      // 配置读取期间可能已切换工作区；先校验，避免污染另一个工作区的保存基线。
      if (useWorkspaceStore.getState().workspacePath !== workspacePath) return;

      const current = get();
      const currentNotes = new Map(current.notes.map((note) => [note.id, note]));
      const currentPaths = new Set(current.notes.map((note) => note.filePath));
      const pinnedNoteIdSet = new Set(pinnedNoteIds);
      // 已在本地删除或改名的文件也可能残留在早先的扫描快照里。
      const scannedNotes = data.notes.filter(
        (note) =>
          !beforeScan || !note.filePath || !initialFileStates.has(note.filePath) || currentPaths.has(note.filePath)
      );
      const notesWithPinState: Note[] = scannedNotes.map((note) => {
        if (isReadOnlyFile(note.id)) return note;
        const existingNote = currentNotes.get(note.id);
        if (note.deferred) {
          // A note can finish opening while a refresh is in flight. Keep the real body and its baseline.
          if (existingNote && !existingNote.deferred && existingNote.filePath === note.filePath) {
            return { ...existingNote, isPinned: pinnedNoteIdSet.has(note.id) };
          }
          setLastSavedContent(note.id, undefined);
          return {
            ...note,
            ...(existingNote?.unavailable && existingNote.filePath === note.filePath && { unavailable: true }),
            isPinned: pinnedNoteIdSet.has(note.id)
          };
        }
        const localContent =
          current.selectedNoteId === note.id ? current.editorContent : (existingNote?.content ?? note.content);
        const preserveLocalContent = Boolean(
          existingNote &&
          !existingNote.deferred &&
          note.filePath &&
          existingNote.filePath === note.filePath &&
          shouldPreserveContent(existingNote, localContent, initialFileStates, Boolean(beforeScan))
        );
        const content = preserveLocalContent ? localContent : note.content;

        // 保留本地草稿时也保留其保存基线，不能把扫描快照误记成已保存内容。
        if (!preserveLocalContent) setLastSavedContent(note.id, note.content);
        return {
          ...note,
          content,
          updatedAt: preserveLocalContent ? existingNote?.updatedAt : note.updatedAt,
          isPinned: pinnedNoteIdSet.has(note.id),
          github: isAttachment(note.id) ? undefined : parseGitHubMetadata(content)
        };
      });

      // 扫描快照可能不含刚创建的文件，或已被外部删除但仍有本地草稿的文件。
      // 保留当前工作区内这些记录，不能因刷新把唯一的内存正文清掉。
      const scannedIds = new Set(scannedNotes.map((note) => note.id));
      const workspacePrefix = workspacePath ? `${workspacePath.replaceAll("\\", "/").replace(/\/+$/, "")}/` : null;
      for (const note of current.notes) {
        if (scannedIds.has(note.id) || note.deferred || !note.filePath || !workspacePrefix) continue;
        if (!note.filePath.replaceAll("\\", "/").startsWith(workspacePrefix)) continue;
        const content = current.selectedNoteId === note.id ? current.editorContent : note.content;
        if (shouldPreserveContent(note, content, initialFileStates, Boolean(beforeScan))) {
          notesWithPinState.push(
            isReadOnlyFile(note.id)
              ? note
              : { ...note, content, github: isAttachment(note.id) ? undefined : parseGitHubMetadata(content) }
          );
        }
      }

      const availableIds = new Set(notesWithPinState.map((note) => note.id));
      for (const old of current.notes) {
        if (!availableIds.has(old.id) && !(old.filePath && hasPendingSave(old.filePath))) {
          setLastSavedContent(old.id, undefined);
        }
      }
      const selectedNoteId =
        current.selectedNoteId && availableIds.has(current.selectedNoteId) ? current.selectedNoteId : null;
      const currentSelected = selectedNoteId ? current.notes.find((note) => note.id === selectedNoteId) : undefined;
      const selectedNote = selectedNoteId ? notesWithPinState.find((note) => note.id === selectedNoteId) : undefined;
      const preserveUiState = Boolean(
        selectedNote && currentSelected && selectedNote.filePath === currentSelected.filePath
      );

      set({
        notes: notesWithPinState,
        selectedNoteId: preserveUiState ? selectedNoteId : null,
        editorContent: preserveUiState && selectedNote ? selectedNote.content : "",
        openNoteIds: preserveUiState ? current.openNoteIds.filter((id) => availableIds.has(id)) : [],
        playingNoteIds: preserveUiState ? current.playingNoteIds.filter((id) => availableIds.has(id)) : [],
        isLoadingFromFileSystem: false
      });
    }
  };
}
