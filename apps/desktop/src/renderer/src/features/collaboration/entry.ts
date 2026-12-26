import { create } from "zustand";

export const useReviewIndicator = create(() => ({ active: false, pending: 0 }));
export function openReview(folder?: string) {
  window.dispatchEvent(new CustomEvent("app:note-collaboration", { detail: folder }));
}
