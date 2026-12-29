import { EditorView } from "@codemirror/view";
import type { WorkspaceSample } from "@shared/collaboration";
import { useNoteStore } from "@/stores";
import { workspaceFileMode } from "@shared/workspace-files";
import { joinWorkspacePath } from "@/lib/workspace-paths";

export async function sample(root: string, input: WorkspaceSample) {
  const store = useNoteStore.getState();
  if (input.kind === "document" || input.kind === "knowledge") {
    const file = store.notes.find((n) => n.id === input.file);
    if (!file?.filePath || file.filePath !== joinWorkspacePath(root, input.file)) return;
    const { readDocument, knowledgePassages } = await import("./read-document");
    return input.kind === "knowledge"
      ? knowledgePassages(file.filePath, input.file)
      : readDocument(file.filePath, input);
  }

  const note = store.getSelectedNote();
  if (!note?.filePath || note.unavailable || note.filePath !== joinWorkspacePath(root, note.id)) return {};
  const frame = document.querySelector<HTMLElement>("[data-current-file]");
  if (frame?.dataset.currentFile !== note.id) return {};
  const pdf = frame.querySelector<HTMLElement>("[data-pdf-page]");
  const table = frame.querySelector<HTMLElement>("[data-table-preview]");
  const location = {
    file: note.id,
    workspaceMode: document.querySelector<HTMLElement>("[data-workspace-mode]")?.dataset.workspaceMode,
    editorFocused: frame.contains(document.activeElement),
    page: pdf ? Number(pdf.dataset.pdfPage) : undefined,
    sheet: table ? Number(table.dataset.sheet) : undefined,
    visibleRows: table ? [Number(table.dataset.firstRow), Number(table.dataset.lastRow)] : undefined
  };
  if (!input.files.includes(note.id)) return input.documents.includes(note.id) ? location : {};
  if (workspaceFileMode(note.id) !== "edit" || note.deferred) return location;
  const editor = frame.querySelector<HTMLElement>("[data-active-note] .cm-editor");
  const view = editor && EditorView.findFromDOM(editor);
  const doc = view?.state.doc;
  const content = note.content.replace(/\r\n?/g, "\n");
  // Ignore transient old selections while switching documents or modes.
  const range = doc && doc.toString() === content ? view?.state.selection.main : undefined;
  const line = range && doc?.lineAt(range.head);
  const start = input.offset;
  const end = Math.min(start + 16000, content.length);
  return {
    ...location,
    offset: start,
    text: content.slice(start, end),
    length: content.length,
    next: end < content.length ? end : null,
    cursor: line && range ? { line: line.number, column: range.head - line.from, offset: range.head } : undefined,
    selection:
      range && !range.empty
        ? {
            from: range.from,
            to: range.to,
            text: content.slice(range.from, Math.min(range.to, range.from + 8000)),
            truncated: range.to - range.from > 8000
          }
        : undefined
  };
}
