import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { keepOnHotReload } from "../hot-state";
import type { NoteStore } from "./types";
import { createNoteActions } from "./actions";
import { applyPersistence } from "./persistence";
import { createFileEventHandlers } from "./file-events";
import { createLoaders } from "./loaders";
import { createSelectors } from "./selectors";

export { clearAllDebouncedSaves, clearPendingSave, flushAllDebouncedSaves } from "./persistence";

const initializeNotes = immer<NoteStore>((set, get) => ({
  notes: [],
  selectedNoteId: null,
  editorContent: "",
  openNoteIds: [],
  playingNoteIds: [],
  savingNoteIds: new Set(),
  isLoadingFromFileSystem: false,

  ...createNoteActions(set, get),
  ...applyPersistence(set, get),
  ...createFileEventHandlers(set, get),
  ...createLoaders(set, get),
  ...createSelectors(get)
}));

export const useNoteStore = keepOnHotReload(import.meta.hot?.data, "notes", () => create<NoteStore>()(initializeNotes));
