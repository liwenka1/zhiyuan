import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast, type ExternalToast } from "sonner";
import type { MarkdownImportResult, SkippedMarkdownFile } from "@shared";
import {
  chooseImportedNote,
  describeMarkdownImport,
  type ImportedNoteChoice
} from "@/components/app/markdown-import-details";
import { getWorkspaceEntryName, getWorkspaceRelativePath, joinWorkspacePath } from "@/lib/workspace-paths";
import { useWorkspaceStore } from "@/stores/use-workspace-store";
import { useMarkdownFileDrop } from "./use-markdown-file-drop";

export interface MarkdownDropResult extends Partial<MarkdownImportResult> {
  importedCount: number;
  skippedCount: number;
  importedNoteIds?: string[];
  existingNoteId?: string;
}

export function getIndexedExistingNoteId(skippedFiles: readonly SkippedMarkdownFile[], noteIds: ReadonlySet<string>) {
  const skipped = skippedFiles.length === 1 ? skippedFiles[0] : undefined;
  const id = skipped?.reason === "alreadyInWorkspace" ? skipped.existingNoteId : undefined;
  return id && noteIds.has(id) ? id : undefined;
}

export type OpenImportedNote = (noteId: string, savedPath: string) => void;

export interface MarkdownDropDestination {
  id: string | null;
  name: string;
  reveal?: (folderId: string | null) => boolean;
}

interface UseExternalMarkdownDropOptions {
  onImportExternalMarkdownFiles?: (sourcePaths: string[]) => Promise<MarkdownDropResult>;
  onOpenImportedNote?: OpenImportedNote;
  onOpenExistingNote?: OpenImportedNote;
  destination?: MarkdownDropDestination;
  onHoverChange?: (hovering: boolean) => void;
  onImportCompleted?: (result: MarkdownDropResult) => void;
}

function getImportedNoteChoices(workspacePath: string | null, result: MarkdownDropResult) {
  const choices: ImportedNoteChoice[] = [];
  if (!workspacePath || !result.importedNoteIds?.length) return choices;
  const availableIds = new Set(result.importedNoteIds);
  const originalNames = new Map(result.renamedFiles?.map(({ savedName, originalName }) => [savedName, originalName]));
  for (const savedPath of result.importedPaths ?? []) {
    const id = getWorkspaceRelativePath(workspacePath, savedPath);
    if (!id) continue;
    const savedName = getWorkspaceEntryName(id);
    choices.push({
      id,
      savedPath,
      savedName,
      originalName: originalNames.get(savedName),
      available: availableIds.has(id)
    });
  }
  return choices;
}

export function useExternalMarkdownDrop({
  onImportExternalMarkdownFiles,
  onOpenImportedNote,
  onOpenExistingNote = onOpenImportedNote,
  destination,
  onHoverChange,
  onImportCompleted
}: UseExternalMarkdownDropOptions) {
  const { t } = useTranslation("note");
  const latestDrop = useRef(0);
  const hasImportHandler = typeof onImportExternalMarkdownFiles === "function";
  const { isFileDropHover, isMarkdownDropHover, isDropping, dragHandlers } = useMarkdownFileDrop({
    onDropMarkdownFiles: async (sourcePaths, skippedBeforeImport) => {
      if (!onImportExternalMarkdownFiles) return;

      const dropId = ++latestDrop.current;
      const { revision, workspacePath } = useWorkspaceStore.getState();
      const isCurrentWorkspace = () => useWorkspaceStore.getState().revision === revision;
      const canOpen = () => {
        if (isCurrentWorkspace()) return true;
        toast.info(t("externalDrop.noteUnavailable"));
        return false;
      };
      let result: MarkdownDropResult;
      try {
        result = await onImportExternalMarkdownFiles(sourcePaths);
      } catch (error) {
        if (!isCurrentWorkspace()) return;
        throw error;
      }
      if (!isCurrentWorkspace()) return;
      const skippedCount = skippedBeforeImport.length + result.skippedCount;
      const skippedFiles = [...skippedBeforeImport, ...(result.skippedFiles ?? [])];
      const options: ExternalToast = { description: describeMarkdownImport(t, skippedFiles, result.renamedFiles) };
      if (!result.importedCount) {
        if (!skippedBeforeImport.length && result.alreadyInWorkspaceCount === sourcePaths.length) {
          const id = result.existingNoteId;
          if (sourcePaths.length === 1 && id && workspacePath && onOpenExistingNote) {
            options.action = {
              label: t("externalDrop.openExistingNote"),
              onClick: (event) => {
                event.currentTarget.blur();
                if (canOpen()) onOpenExistingNote(id, joinWorkspacePath(workspacePath, id));
              }
            };
          }
          toast.info(t("externalDrop.alreadyInWorkspace"), options);
        } else {
          toast.error(
            skippedCount ? t("externalDrop.noneImported", { count: skippedCount }) : t("externalDrop.dropFailed"),
            options
          );
        }
        return;
      }

      const message = t(skippedCount > 0 ? "externalDrop.importSuccessWithSkipped" : "externalDrop.importSuccess", {
        count: result.importedCount,
        skippedCount,
        context: destination ? "folder" : undefined,
        folder: destination?.name
      });
      const revealFolder = destination?.reveal;
      if (destination && revealFolder) {
        options.action = {
          label: t(destination.id === null ? "externalDrop.viewAllNotes" : "externalDrop.viewFolder"),
          onClick: (event) => {
            // Let Sonner restore its previous focus before the folder row takes focus.
            event.currentTarget.blur();
            if (!isCurrentWorkspace() || !revealFolder(destination.id)) {
              toast.info(t("externalDrop.destinationUnavailable"));
            }
          }
        };
      }
      const choices = onOpenImportedNote ? getImportedNoteChoices(workspacePath, result) : [];
      const firstAvailable = choices.find((note) => note.available);
      if (onOpenImportedNote && firstAvailable) {
        const choose = result.importedCount > 1;
        // Sonner renders cancel as the secondary button when both actions are available.
        if (options.action) options.cancel = options.action;
        options.action = {
          label: t(choose ? "externalDrop.chooseNote" : "externalDrop.openNote"),
          onClick: (event) => {
            event.currentTarget.blur();
            if (!canOpen()) return;
            if (choose) {
              chooseImportedNote(choices, (note) => {
                if (canOpen()) onOpenImportedNote(note.id, note.savedPath);
              });
            } else {
              onOpenImportedNote(firstAvailable.id, firstAvailable.savedPath);
            }
          }
        };
      }
      toast.success(message, options);
      if (dropId === latestDrop.current) onImportCompleted?.({ ...result, skippedCount, skippedFiles });
    },
    onHoverChange: hasImportHandler ? onHoverChange : undefined
  });

  return {
    isFileDropHover: hasImportHandler ? isFileDropHover : false,
    destinationHint:
      hasImportHandler && isMarkdownDropHover && destination
        ? t("externalDrop.hoverDestination", { folder: destination.name })
        : undefined,
    isImportingExternal: hasImportHandler ? isDropping : false,
    dragHandlers: hasImportHandler ? dragHandlers : undefined
  };
}
