import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useWorkspaceStore } from "@/stores/use-workspace-store";
import { useMarkdownFileDrop } from "./use-markdown-file-drop";

export type MarkdownDropResult = {
  importedCount: number;
  skippedCount: number;
  alreadyInWorkspaceCount?: number;
  importedPaths?: string[];
  importedNoteIds?: string[];
};

interface UseExternalMarkdownDropOptions {
  onImportExternalMarkdownFiles?: (sourcePaths: string[]) => Promise<MarkdownDropResult>;
  destination?: { id: string | null; name: string; reveal?: (folderId: string | null) => boolean };
  onHoverChange?: (hovering: boolean) => void;
  onImportCompleted?: (result: MarkdownDropResult) => void;
}

export function useExternalMarkdownDrop({
  onImportExternalMarkdownFiles,
  destination,
  onHoverChange,
  onImportCompleted
}: UseExternalMarkdownDropOptions) {
  const { t } = useTranslation("note");
  const latestDrop = useRef(0);
  const hasImportHandler = typeof onImportExternalMarkdownFiles === "function";
  const { isFileDropHover, isDropping, dragHandlers } = useMarkdownFileDrop({
    onDropMarkdownFiles: async (sourcePaths, skippedBeforeImport) => {
      if (!onImportExternalMarkdownFiles) return;

      const dropId = ++latestDrop.current;
      const { revision } = useWorkspaceStore.getState();
      const isCurrentWorkspace = () => useWorkspaceStore.getState().revision === revision;
      let result: MarkdownDropResult;
      try {
        result = await onImportExternalMarkdownFiles(sourcePaths);
      } catch (error) {
        if (!isCurrentWorkspace()) return;
        throw error;
      }
      if (!isCurrentWorkspace()) return;
      if (result.alreadyInWorkspaceCount === sourcePaths.length) {
        toast.info(t("externalDrop.alreadyInWorkspace"));
        return;
      }
      if (result.importedCount > 0) {
        const skippedCount = skippedBeforeImport + result.skippedCount;
        const message = t(skippedCount > 0 ? "externalDrop.importSuccessWithSkipped" : "externalDrop.importSuccess", {
          count: result.importedCount,
          skippedCount,
          context: destination ? "folder" : undefined,
          folder: destination?.name
        });
        const revealFolder = destination?.reveal;
        if (destination && revealFolder) {
          toast.success(message, {
            action: {
              label: t(destination.id === null ? "externalDrop.viewAllNotes" : "externalDrop.viewFolder"),
              onClick: (event) => {
                // Let Sonner restore its previous focus before the folder row takes focus.
                event.currentTarget.blur();
                if (!isCurrentWorkspace() || !revealFolder(destination.id)) {
                  toast.info(t("externalDrop.destinationUnavailable"));
                }
              }
            }
          });
        } else {
          toast.success(message);
        }
        if (dropId === latestDrop.current) onImportCompleted?.({ ...result, skippedCount });
        return;
      }

      throw new Error("No markdown files imported");
    },
    onHoverChange: hasImportHandler ? onHoverChange : undefined
  });

  return {
    isFileDropHover: hasImportHandler ? isFileDropHover : false,
    isImportingExternal: hasImportHandler ? isDropping : false,
    dragHandlers: hasImportHandler ? dragHandlers : undefined
  };
}
