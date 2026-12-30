import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";
import { extension, isAttachment, workspaceFileKind } from "@shared/workspace-files";
import type { Note } from "@/types";

// Report completion from the mounted view, not from the earlier read/parse request.
export const PreviewReady = createContext<(() => void) | undefined>(undefined);

export function usePreviewReady(ready = true) {
  const notify = useContext(PreviewReady);
  useLayoutEffect(() => {
    if (ready) notify?.();
  }, [ready, notify]);
  // While switching files the outer viewport already supplies the progress bar.
  return !!notify;
}

export function previewKey(file: Note) {
  const path = file.filePath ?? file.id;
  // A watcher update must prepare a fresh document without remounting editable text on every keystroke.
  return workspaceFileKind(file.id) === "document" ? path + "\0" + file.updatedAt : path;
}

function needsPreview(file: Note, previewMode: boolean, sourcePreview: boolean) {
  if (!isAttachment(file.id)) return previewMode;
  const kind = workspaceFileKind(file.id);
  const ext = extension(file.id);
  return (
    kind === "document" ||
    kind === "image" ||
    kind === "video" ||
    kind === "audio" ||
    sourcePreview ||
    ext === "csv" ||
    ext === "tsv"
  );
}

export function usePreviewTransition(
  selected: Note | undefined,
  notes: Note[],
  previewMode: boolean,
  sourcePreview: boolean
) {
  const [shown, setShown] = useState<Note>();
  const complete = useCallback(() => setShown(selected), [selected]);
  const different = shown && selected ? previewKey(selected) !== previewKey(shown) : selected !== shown;
  const pending = different && !!selected && needsPreview(selected, previewMode, sourcePreview);
  // Rapid clicks can evict the last visible file from the recent list. Only keep
  // it if it still belongs to this workspace, using live drafts for text.
  const previous = pending && shown && notes.find((file) => file.id === shown.id && file.filePath === shown.filePath);
  if (different && !pending) setShown(selected);
  if (pending && shown && !previous) setShown(undefined);
  const visible = previous && shown ? (workspaceFileKind(shown.id) === "document" ? shown : previous) : selected;
  return { visible, preparing: previous ? selected : undefined, pending, onReady: pending ? complete : undefined };
}
