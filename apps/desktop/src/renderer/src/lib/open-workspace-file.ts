import { toast } from "sonner";
import { shellIpc } from "@/ipc";
import i18n from "@/lib/i18n";
import { workspaceFileKind } from "@shared/workspace-files";
import { useNoteStore } from "@/stores/note-store";

export function openInDefaultApp(path: string) {
  void shellIpc.openPath(path).catch(() => toast.error(i18n.t("editor:errors.openLocalFileFailed")));
}

/** Search and the file list always use the same opening behavior. */
export function openWorkspaceFile(id: string) {
  const store = useNoteStore.getState();
  const file = store.notes.find((item) => item.id === id);
  if (!file) return false;
  const kind = workspaceFileKind(id);
  if (kind === "archive" || kind === "document") {
    if (!file.filePath) return false;
    openInDefaultApp(file.filePath);
    return true;
  }
  if (store.selectedNoteId !== id) store.selectNote(id);
  return useNoteStore.getState().selectedNoteId === id;
}
