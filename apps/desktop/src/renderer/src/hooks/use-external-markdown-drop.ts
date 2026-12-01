import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useWorkspaceStore } from "@/stores/use-workspace-store";
import { useMarkdownFileDrop } from "./use-markdown-file-drop";

type ImportResult = {
  importedCount: number;
  skippedCount: number;
  alreadyInWorkspaceCount?: number;
  importedPaths?: string[];
  importedNoteIds?: string[];
};

interface UseExternalMarkdownDropOptions {
  onImportExternalMarkdownFiles?: (sourcePaths: string[]) => Promise<ImportResult>;
  onHoverChange?: (hovering: boolean) => void;
  onImportCompleted?: (result: ImportResult) => void;
}

export function useExternalMarkdownDrop({
  onImportExternalMarkdownFiles,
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
          skippedCount > 0
            ? t("externalDrop.importSuccessWithSkipped", {
                importedCount: result.importedCount,
                skippedCount
              })
            : t("externalDrop.importSuccess", { count: result.importedCount })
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
