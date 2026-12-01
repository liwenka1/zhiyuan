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
  destinationName?: string;
  onHoverChange?: (hovering: boolean) => void;
  onImportCompleted?: (result: MarkdownDropResult) => void;
}

export function useExternalMarkdownDrop({
  onImportExternalMarkdownFiles,
  destinationName,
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
      const result = await onImportExternalMarkdownFiles(sourcePaths);
      if (useWorkspaceStore.getState().revision !== revision) return;
      if (result.alreadyInWorkspaceCount === sourcePaths.length) {
        toast.info(t("externalDrop.alreadyInWorkspace"));
        return;
      }
      if (result.importedCount > 0) {
        const skippedCount = skippedBeforeImport + result.skippedCount;
        toast.success(
          t(skippedCount > 0 ? "externalDrop.importSuccessWithSkipped" : "externalDrop.importSuccess", {
            count: result.importedCount,
            skippedCount,
            context: destinationName ? "folder" : undefined,
            folder: destinationName
          })
        );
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
