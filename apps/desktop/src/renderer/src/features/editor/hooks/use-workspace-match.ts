import { EditorView } from "@codemirror/view";
import { useLayoutEffect } from "react";
import { create } from "zustand";
import type { ContentMatch } from "@/components/app/content-search";
import { useNoteStore, useWorkspaceStore } from "@/stores";

const usePendingMatch = create<{ match: ContentMatch | null; revision: number }>(() => ({ match: null, revision: -1 }));

export function useHasPendingMatch(noteId: string) {
  return usePendingMatch((state) => state.match?.id === noteId);
}

export function requestWorkspaceMatch(match: ContentMatch) {
  usePendingMatch.setState({ match, revision: useWorkspaceStore.getState().revision });
}

// Wait for CodeMirror to mount, including when switching from preview or opening a new tab.
export function useWorkspaceMatch(view: EditorView | null, noteId: string, active: boolean) {
  const pending = usePendingMatch();
  useLayoutEffect(() => {
    const { match, revision } = pending;
    if (!view || !active || !match || match.id !== noteId) return;
    const frame = requestAnimationFrame(() => {
      if (usePendingMatch.getState() !== pending) return;
      usePendingMatch.setState({ match: null });
      if (
        !view.dom.isConnected ||
        useWorkspaceStore.getState().revision !== revision ||
        useNoteStore.getState().selectedNoteId !== noteId
      )
        return;
      const doc = view.state.doc;
      if (match.line > doc.lines) return;
      const line = doc.line(match.line);
      const offset = line.text.startsWith(match.match, match.column) ? match.column : line.text.indexOf(match.match);
      if (offset < 0) return;
      const anchor = line.from + offset;
      const head = anchor + match.match.length;
      view.dispatch({
        selection: { anchor, head },
        effects: EditorView.scrollIntoView(anchor, { y: "center" })
      });
      view.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active, noteId, pending, view]);
}
