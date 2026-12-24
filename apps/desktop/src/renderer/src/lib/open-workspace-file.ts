import { toast } from "sonner";
import { shellIpc } from "@/ipc";
import i18n from "@/lib/i18n";
import { workspaceFileKind } from "@shared/workspace-files";
import { useNoteStore } from "@/stores/note-store";

export function openInDefaultApp(path: string) {
  void shellIpc.openPath(path).catch(() => toast.error(i18n.t("editor:errors.openLocalFileFailed")));
}

let latestOpen = 0;

/** Only switch the editor once a real body is available. A slower earlier click cannot replace a later one. */
export function openWorkspaceFile(id: string, onOpened?: () => void) {
  const request = ++latestOpen;
  const store = useNoteStore.getState();
  const file = store.notes.find((item) => item.id === id);
  if (!file) return false;
  const kind = workspaceFileKind(id);
  if (kind === "archive" || kind === "document") {
    if (!file.filePath) return false;
    openInDefaultApp(file.filePath);
    onOpened?.();
    return true;
  }
  const activate = () => {
    const current = useNoteStore.getState();
    if (request !== latestOpen || current.selectedNoteId !== store.selectedNoteId) return false;
    if (current.selectedNoteId !== id) current.selectNote(id);
    if (useNoteStore.getState().selectedNoteId !== id) return false;
    onOpened?.();
    return true;
  };
  if (!file.deferred) return activate();
  void store.ensureNoteLoaded(id).then((loaded) => {
    if (loaded) activate();
  });
  return true;
}
