import { inFolder } from "@/lib/workspace-paths";
import { isAttachment, isReadOnlyFile } from "@shared/workspace-files";
import type { NoteStoreGet, NoteStoreSet } from "./types";
import type { Note } from "@/types";
import { handleFileAdded, handleFileChanged } from "@/lib/file-watcher";
import { useWorkspaceStore } from "../use-workspace-store";
import { useFolderStore } from "../use-folder-store";
import {
  clearPendingSave,
  getLastSavedContent,
  hasPendingSave,
  isOwnSaveContent,
  recordSaveConflict,
  setLastSavedContent
} from "./persistence";
import { parseGitHubMetadata } from "@/lib/github-metadata";
import { toast } from "sonner";
import i18n from "@/lib/i18n";

export function createFileEventHandlers(set: NoteStoreSet, get: NoteStoreGet) {
  const pendingFileReads = new Map<string, symbol>();
  const pendingFileAdds = new Map<string, { fullPath: string; revision: number; completion: Promise<void> }>();
  const attachments = new Map<string, Note>();
  let flush: Promise<void> | undefined;

  // Imports and the watcher can report the same tree. Commit one list update per burst,
  // checking for deletion, a superseding read and a workspace switch at commit time.
  function enqueueAttachment(note: Note) {
    attachments.set(note.id, note);
    flush ??= new Promise<void>((resolve) => setTimeout(resolve, 12)).then(() => {
      flush = undefined;
      const { workspacePath, revision } = useWorkspaceStore.getState();
      const current = get().notes;
      const indexes = new Map(current.map((file, index) => [file.id, index]));
      const batch = [...attachments.values()];
      attachments.clear();
      set((state) => {
        for (const file of batch) {
          const pending = pendingFileAdds.get(file.id);
          if (!workspacePath || !pending || pending.revision !== revision || pending.fullPath !== file.filePath)
            continue;
          const index = indexes.get(file.id);
          if (index === undefined) state.notes.push(file);
          else if (current[index].filePath === file.filePath) {
            state.notes[index].updatedAt = nextAttachmentTime(current[index]);
            if (current[index].deferred && file.deferred) state.notes[index].deferred = file.deferred;
          }
        }
      });
    });
    return flush;
  }

  function nextAttachmentTime(file: Note) {
    const last = Date.parse(file.updatedAt ?? "") || 0;
    return new Date(Math.max(Date.now(), last + 1)).toISOString();
  }

  const handlers = {
    handleFileAddedEvent: async (filePath: string, fullPath: string) => {
      const { workspacePath, revision } = useWorkspaceStore.getState();
      if (!workspacePath) return;
      const attachment = isAttachment(filePath);
      if (attachment) {
        const pending = pendingFileAdds.get(filePath);
        if (pending?.fullPath === fullPath && pending.revision === revision) return pending.completion;
        attachments.delete(filePath);
      } else if (get().notes.some((note) => note.id === filePath && note.filePath === fullPath)) {
        await handlers.handleFileChangedEvent(filePath, fullPath);
        return;
      }

      const completion: Promise<void> = handleFileAdded(filePath, fullPath, get().notes)
        .then(async (newNote) => {
          const latest = pendingFileAdds.get(filePath);
          if (latest?.completion !== completion) {
            // An open request can be waiting for the newer read started by a watcher event.
            if (latest?.fullPath === fullPath && latest.revision === revision) await latest.completion;
            return;
          }
          const workspace = useWorkspaceStore.getState();
          if (!newNote || workspace.revision !== revision || workspace.workspacePath !== workspacePath) return;
          if (attachment) return enqueueAttachment(newNote);
          if (get().notes.some((note) => note.id === newNote.id)) return;

          set((state) => {
            state.notes.push(newNote);
          });
          setLastSavedContent(newNote.id, newNote.content);

          if (newNote.folderId) {
            const folderStore = useFolderStore.getState();
            folderStore.setFolders(
              folderStore.folders.map((folder) =>
                inFolder(newNote.folderId, folder.id) ? { ...folder, noteCount: (folder.noteCount || 0) + 1 } : folder
              )
            );
          }
        })
        .finally(() => {
          if (pendingFileAdds.get(filePath)?.completion === completion) pendingFileAdds.delete(filePath);
        });
      pendingFileAdds.set(filePath, { fullPath, revision, completion });
      await completion;
    },

    handleFileDeletedEvent: (filePath: string) => {
      attachments.delete(filePath);
      pendingFileReads.delete(filePath);
      pendingFileAdds.delete(filePath);
      const note = get().notes.find((n) => n.id === filePath);
      if (!note) return;

      const lastSavedContent = getLastSavedContent(filePath) ?? note.content;
      const displayedContent = get().selectedNoteId === filePath ? get().editorContent : note.content;
      if (
        (note.filePath && hasPendingSave(note.filePath)) ||
        note.content !== lastSavedContent ||
        displayedContent !== lastSavedContent
      ) {
        recordSaveConflict(note.id, note.filePath!, displayedContent, null);
        toast.warning(i18n.t("note:errors.externalChangeConflict"));
        return;
      }

      const folderId = note.folderId;
      clearPendingSave(filePath);

      set((state) => {
        state.notes = state.notes.filter((n) => n.id !== filePath);
        state.openNoteIds = state.openNoteIds.filter((id) => id !== filePath);
        state.playingNoteIds = state.playingNoteIds.filter((id) => id !== filePath);

        if (state.selectedNoteId === filePath) {
          state.selectedNoteId = null;
          state.editorContent = "";
        }
      });

      if (folderId && !isAttachment(filePath)) {
        const folderStore = useFolderStore.getState();
        folderStore.setFolders(
          folderStore.folders.map((folder) =>
            inFolder(folderId, folder.id) ? { ...folder, noteCount: Math.max(0, (folder.noteCount || 0) - 1) } : folder
          )
        );
      }
    },

    handleFileChangedEvent: async (filePath: string, fullPath: string) => {
      pendingFileReads.delete(filePath);
      const workspacePath = useWorkspaceStore.getState().workspacePath;
      const note = get().notes.find((n) => n.id === filePath);
      if (!workspacePath || !note || note.filePath !== fullPath) return;

      if (isReadOnlyFile(filePath) || (isAttachment(filePath) && note.deferred && !note.unavailable)) {
        set((state) => {
          const file = state.notes.find((item) => item.id === filePath);
          if (!file) return;
          // An explicit import and a watcher change can occur in the same millisecond.
          file.updatedAt = nextAttachmentTime(file);
          if (file.deferred) file.deferred = { ...file.deferred };
        });
        return;
      }
      let baseline = getLastSavedContent(filePath) ?? note.content;

      const readToken = Symbol("file-change-read");
      pendingFileReads.set(filePath, readToken);
      try {
        for (;;) {
          const content = await handleFileChanged(filePath, fullPath);
          if (content === null || pendingFileReads.get(filePath) !== readToken) return;

          // 文件读取期间可能发生输入、切换工作区或重命名，迟到的结果不能覆盖新状态。
          const current = get();
          const currentNote = current.notes.find((item) => item.id === filePath);
          if (
            useWorkspaceStore.getState().workspacePath !== workspacePath ||
            !currentNote ||
            currentNote.filePath !== fullPath
          ) {
            return;
          }
          const currentSavedContent = getLastSavedContent(filePath) ?? baseline;
          // Read again when another save completed during the read. The event may be an external write after that save.
          if (currentSavedContent !== baseline) {
            baseline = currentSavedContent;
            continue;
          }
          // Read before deciding: dirty notes can also receive their own save notifications.
          if ((!currentNote.deferred && content === currentSavedContent) || isOwnSaveContent(fullPath, content)) return;
          const currentDisplayedContent =
            current.selectedNoteId === filePath ? current.editorContent : currentNote.content;
          if (
            hasPendingSave(fullPath) ||
            currentNote.content !== currentSavedContent ||
            currentDisplayedContent !== currentSavedContent
          ) {
            recordSaveConflict(filePath, fullPath, currentDisplayedContent, content);
            toast.warning(i18n.t("note:errors.externalChangeConflict"));
            return;
          }

          set((state) => {
            const targetNote = state.notes.find((n) => n.id === filePath);
            if (targetNote) {
              delete targetNote.deferred;
              targetNote.content = content;
              targetNote.updatedAt = new Date().toISOString();
              delete targetNote.unavailable;
              targetNote.github = isAttachment(filePath) ? undefined : parseGitHubMetadata(content);
              if (state.selectedNoteId === filePath) {
                state.editorContent = content;
              }
              setLastSavedContent(filePath, content);
            }
          });
          return;
        }
      } finally {
        if (pendingFileReads.get(filePath) === readToken) {
          pendingFileReads.delete(filePath);
        }
      }
    }
  };
  return handlers;
}
