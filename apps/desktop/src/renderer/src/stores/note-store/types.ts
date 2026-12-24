import type { Note } from "@/types";

export interface NoteStoreState {
  notes: Note[];
  selectedNoteId: string | null;
  editorContent: string;
  openNoteIds: string[];
  playingNoteIds: string[];
  savingNoteIds: Set<string>;
  isLoadingFromFileSystem: boolean;
}

export interface MoveNoteOptions {
  silent?: boolean;
}

export interface MoveNoteResult {
  moved: boolean;
  reason?: "no-workspace" | "invalid-target" | "same-folder" | "target-exists" | "failed";
  errorMessage?: string;
  renamed?: boolean;
}

export type NoteLoadSnapshot = ReadonlyMap<string, { content: string; savedContent?: string; hasEdits: boolean }>;

export interface NoteStore extends NoteStoreState {
  setNotes: (notes: Note[]) => void;
  ensureNoteLoaded: (noteId: string) => Promise<Note | undefined>;
  selectNote: (noteId: string) => void;
  createNote: (folderId?: string, title?: string) => Promise<string | undefined>;
  updateNoteContent: (content: string) => void;
  updateNoteContentById: (noteId: string, content: string) => void;
  formatCurrentNote: () => Promise<void>;
  deleteNote: (noteId: string) => void;
  renameNote: (noteId: string, newTitle: string) => Promise<void>;
  duplicateNote: (noteId: string) => Promise<void>;
  togglePinNote: (noteId: string) => Promise<void>;
  moveNote: (noteId: string, targetFolderId: string, options?: MoveNoteOptions) => Promise<MoveNoteResult>;

  loadFromFileSystem: (
    data: { notes: Note[] },
    expectedWorkspacePath?: string,
    beforeScan?: NoteLoadSnapshot
  ) => Promise<void>;
  saveNoteToFileSystem: (noteId: string, content: string, expectedFilePath?: string) => Promise<void>;
  resolveSaveConflict: (
    filePath: string,
    saveAsTitle?: string,
    existingFileMessage?: string
  ) => Promise<{ originalReadFailed: boolean } | null>;

  setNotePlaying: (noteId: string, isPlaying: boolean) => void;

  handleFileAddedEvent: (filePath: string, fullPath: string) => Promise<void>;
  handleFileDeletedEvent: (filePath: string) => void;
  handleFileChangedEvent: (filePath: string, fullPath: string) => Promise<void>;

  getSelectedNote: () => Note | undefined;
  getNotesByFolder: (folderId: string) => Note[];
}

export type NoteStoreSet = (fn: ((state: NoteStore) => void) | Partial<NoteStore>) => void;
export type NoteStoreGet = () => NoteStore;
