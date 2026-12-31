import type { ShareNotes } from "@shared/collaboration";
import { create } from "zustand";

export const useReviewIndicator = create(() => ({ active: false, pending: 0, unread: false }));
export function openReview(folder?: string) {
  window.dispatchEvent(new CustomEvent("app:note-collaboration", { detail: folder }));
}

export function openCurrentCollaboration() {
  window.dispatchEvent(new Event("app:compose-current"));
}

export interface FileTarget {
  ids: string[];
  selection?: ShareNotes["selection"];
}
export function openFileCollaboration(ids: string[], selection?: ShareNotes["selection"]) {
  window.dispatchEvent(new CustomEvent<FileTarget>("app:compose-files", { detail: { ids, selection } }));
}
