import { create } from "zustand";

export const useReviewIndicator = create(() => ({ active: false, pending: 0, showing: false, unread: false }));
export function openCollaboration() {
  window.dispatchEvent(new Event("app:workspace-collaboration"));
}
export function openReview(folder?: string) {
  window.dispatchEvent(new CustomEvent("app:note-collaboration", { detail: folder }));
}
