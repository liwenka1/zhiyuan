import { isReadOnlyFile } from "@shared/workspace-files";
import type { Note } from "@/types";
import type { NoteStoreGet } from "./types";
import { assertNoSaveConflict, clearDebouncedSave, getLastSavedContent, hasPendingSave } from "./persistence";

/** A path operation must not turn a clean editor cache into a filesystem write. */
export async function saveNoteBeforePathChange(
  get: NoteStoreGet,
  noteId: string,
  snapshot?: { notes: Note[]; note: Note }
): Promise<string | undefined> {
  const state = get();
  // A bulk move already has the note. Re-read only if the store changed during a save.
  const note =
    snapshot?.notes === state.notes && snapshot.note.id === noteId
      ? snapshot.note
      : state.notes.find((item) => item.id === noteId);
  if (!note?.filePath || note.deferred || isReadOnlyFile(noteId)) return;
  assertNoSaveConflict(note.filePath);
  const content = state.selectedNoteId === noteId ? state.editorContent : note.content;
  const savedContent = getLastSavedContent(noteId) ?? note.content;
  const needsSave = hasPendingSave(note.filePath) || content !== savedContent;
  clearDebouncedSave(noteId, note.filePath);
  if (needsSave) await get().saveNoteToFileSystem(noteId, content, note.filePath);
  return getLastSavedContent(noteId) ?? savedContent;
}
