import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { isAttachment, workspaceFileKind } from "@shared/workspace-files";
import { relativeResourceUrl } from "@shared/resource-path";
import { utilsIpc, workspaceIpc } from "@/ipc";
import { getWorkspaceRelativePath, joinWorkspacePath } from "@/lib/workspace-paths";
import { useNoteStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked } from "@/stores/note-store/operation-guard";
import { toast } from "sonner";
import i18n from "@/lib/i18n";

function markdownReference(noteId: string, fileId: string) {
  const from = noteId.split("/").slice(0, -1);
  const to = fileId.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  const url = relativeResourceUrl([...from.slice(common).map(() => ".."), ...to.slice(common)]);
  const image = workspaceFileKind(fileId) === "image";
  const fileName = to[to.length - 1];
  const label = (image ? fileName.replace(/\.[^.]+$/, "") : fileName).replace(/[\\[\]]/g, "\\$&");
  return (image ? "!" : "") + "[" + label + "](" + url + ")";
}

function insertReferences(view: EditorView, noteId: string, ids: string[], pos: number) {
  if (!ids.length || view.state.readOnly || isEditingBlocked() || !view.dom.isConnected) return;
  if (useNoteStore.getState().selectedNoteId !== noteId || useWorkspaceStore.getState().isLoading) return;
  const insert = ids.map((id) => markdownReference(noteId, id)).join("\n");
  view.dispatch({
    changes: { from: pos, insert },
    selection: { anchor: pos + insert.length },
    userEvent: "input.drop"
  });
}

/** Only a drop inside the visible text editor inserts links. Preview and tabs still open the file. */
export function insertDraggedAttachments(
  ids: string[],
  event: { activatorEvent: Event; delta: { x: number; y: number } }
): boolean {
  const noteId = useNoteStore.getState().selectedNoteId;
  const editor = document.querySelector<HTMLElement>("[data-active-note] .cm-editor");
  if (!noteId || !editor || !(event.activatorEvent instanceof MouseEvent)) return false;
  const { clientX, clientY } = event.activatorEvent;
  const x = clientX + event.delta.x;
  const y = clientY + event.delta.y;
  const rect = editor.getBoundingClientRect();
  if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return false;
  const view = EditorView.findFromDOM(editor);
  if (!view) return false;
  insertReferences(view, noteId, ids, view.posAtCoords({ x, y }) ?? view.state.selection.main.head);
  return true;
}

async function importAttachments(view: EditorView, event: DragEvent, files: File[]) {
  const { workspacePath, revision, isLoading } = useWorkspaceStore.getState();
  const { selectedNoteId: noteId } = useNoteStore.getState();
  if (!workspacePath || !noteId || isLoading || isEditingBlocked() || view.state.readOnly) return;
  const paths = new Set<string>();
  for (const file of files) {
    if (!isAttachment(file.name)) continue;
    try {
      const path = utilsIpc.getPathForFile(file);
      if (path) paths.add(path);
    } catch {
      // Other entries in this drop may still be usable.
    }
  }
  if (!paths.size) throw new Error("No supported attachment");
  const { doc, selection } = view.state;
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? selection.main.head;
  const directory = noteId.split("/").slice(0, -1).join("/");
  const target = directory ? joinWorkspacePath(workspacePath, directory) : workspacePath;
  // Consume the trusted drop in this event turn. The main process resolves aliases and collisions.
  const result = await workspaceIpc.importMarkdownFiles([...paths], target);
  const current = useWorkspaceStore.getState();
  if (current.revision !== revision || current.workspacePath !== workspacePath || current.isLoading) return;
  const ids = result.attachmentIds ?? [];
  insertReferences(view, noteId, ids, view.state.doc === doc ? pos : view.state.selection.main.head);
  if (ids.length < files.length) toast.error(i18n.t("editor:errors.fileDropFailed"));
  for (const path of result.importedPaths) {
    if (useWorkspaceStore.getState().revision !== revision) return;
    const id = getWorkspaceRelativePath(workspacePath, path);
    if (id) await useNoteStore.getState().handleFileAddedEvent(id, path);
  }
}

export function createFileDropExtension(): Extension {
  return EditorView.domEventHandlers({
    drop(event, view) {
      if (!event.dataTransfer?.types.includes("Files") || !event.dataTransfer.files.length) return false;
      event.preventDefault();
      void importAttachments(view, event, Array.from(event.dataTransfer.files)).catch(() => {
        toast.error(i18n.t("editor:errors.fileDropFailed"));
      });
      return true;
    }
  });
}
