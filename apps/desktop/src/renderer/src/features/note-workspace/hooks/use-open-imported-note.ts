import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { fileIpc } from "@/ipc";
import { useNoteStore, useWorkspaceStore } from "@/stores";

export function useOpenImportedNote(openAndFocusNote: (noteId: string) => boolean) {
  const { t } = useTranslation("note");
  const latestRequest = useRef(0);

  return useCallback(
    async (noteId: string, savedPath: string) => {
      const request = ++latestRequest.current;
      const { revision } = useWorkspaceStore.getState();
      const { selectedNoteId } = useNoteStore.getState();
      // The copy can disappear or be replaced before the file watcher updates the note list.
      const readable = await fileIpc.canRead(savedPath).catch(() => false);
      if (request !== latestRequest.current) return;

      const workspace = useWorkspaceStore.getState();
      if (workspace.revision === revision && selectedNoteId !== useNoteStore.getState().selectedNoteId) return;
      if (!readable || workspace.revision !== revision || workspace.isLoading || !openAndFocusNote(noteId)) {
        toast.info(t("externalDrop.noteUnavailable"));
      }
    },
    [openAndFocusNote, t]
  );
}
