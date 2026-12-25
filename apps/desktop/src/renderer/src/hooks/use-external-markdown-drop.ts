import { getFileFilter, setFileFilter } from "@/stores/use-file-filter";
import { allFiles, filterFileMetadata, fileTypeMatcher, type FileMetadata } from "@/lib/file-filter";
import { isAttachment } from "@shared/workspace-files";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast, type ExternalToast } from "sonner";
import type { WorkspaceImportResult, SkippedWorkspaceFile } from "@shared";
import {
  chooseImportedNote,
  describeMarkdownImport,
  type ImportedNoteChoice
} from "@/components/app/markdown-import-details";
import { getWorkspaceEntryName, getWorkspaceRelativePath, joinWorkspacePath } from "@/lib/workspace-paths";
import { useWorkspaceStore } from "@/stores/use-workspace-store";
import { useMarkdownFileDrop } from "./use-markdown-file-drop";

export interface MarkdownDropResult extends Partial<WorkspaceImportResult> {
  importedCount: number;
  skippedCount: number;
  importedNoteIds?: string[];
  importedMetadata?: FileMetadata[];
  existingNoteIds?: string[];
}

export function getIndexedExistingNoteIds(skippedFiles: readonly SkippedWorkspaceFile[], noteIds: ReadonlySet<string>) {
  const existing = new Set<string>();
  for (const file of skippedFiles) {
    if (file.reason === "alreadyInWorkspace" && file.existingNoteId && noteIds.has(file.existingNoteId)) {
      existing.add(file.existingNoteId);
    }
  }
  return [...existing];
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
  tryAutoOpenImportedNote?: (noteId: string) => boolean;
  destination?: MarkdownDropDestination;
  onHoverChange?: (hovering: boolean) => void;
}

function getNoteChoices(workspacePath: string | null, result: MarkdownDropResult, existing: boolean) {
  const choices: ImportedNoteChoice[] = [];
  if (!workspacePath) return choices;
  if (existing) {
    return (result.existingNoteIds ?? []).map((id) => ({
      id,
      savedPath: joinWorkspacePath(workspacePath, id),
      savedName: getWorkspaceEntryName(id),
      available: true
    }));
  }
  if (!result.importedNoteIds?.length) return choices;
  const availableIds = new Set(result.importedNoteIds);
  const originalNames = new Map(result.renamedFiles?.map(({ savedName, originalName }) => [savedName, originalName]));
  for (const savedPath of result.importedPaths ?? []) {
    const id = getWorkspaceRelativePath(workspacePath, savedPath);
    if (!id || isAttachment(id)) continue;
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

function hasFilteredImports(workspacePath: string | null, result: MarkdownDropResult) {
  const { importedPaths, importedMetadata = [] } = result;
  if (!workspacePath || !importedPaths?.length) return false;
  const filter = getFileFilter(workspacePath);
  const matches = fileTypeMatcher(filter.types);
  if (importedPaths.some((path) => !matches(path))) return true;
  if (!importedMetadata.length) return filter.pinnedOnly;
  return filterFileMetadata(importedMetadata, filter, Date.now()).length < importedMetadata.length;
}

export function useExternalMarkdownDrop({
  onImportExternalMarkdownFiles,
  onOpenImportedNote,
  tryAutoOpenImportedNote,
  destination,
  onHoverChange
}: UseExternalMarkdownDropOptions) {
  const { t } = useTranslation("note");
  const latestDrop = useRef(0);
  const cancelPendingAutoOpen = useCallback(() => {
    latestDrop.current += 1;
  }, []);
  const hasImportHandler = typeof onImportExternalMarkdownFiles === "function";
  const { isFileDropHover, isMarkdownDropHover, isDropping, dragHandlers } = useMarkdownFileDrop({
    workspaceDrop: true,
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
      const options: ExternalToast = {
        description: describeMarkdownImport(t, skippedFiles, result.renamedFiles)
      };
      const allExisting =
        !result.importedCount && !skippedBeforeImport.length && result.alreadyInWorkspaceCount === sourcePaths.length;
      if (!result.importedCount && !allExisting) {
        toast.error(
          skippedCount ? t("externalDrop.noneImported", { count: skippedCount }) : t("externalDrop.dropFailed"),
          options
        );
        return;
      }

      const revealFolder = destination?.reveal;
      if (result.importedCount && destination && revealFolder) {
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
      const lastImportedId = result.importedNoteIds?.at(-1);
      const autoOpened =
        result.importedCount > 0 &&
        lastImportedId &&
        dropId === latestDrop.current &&
        tryAutoOpenImportedNote?.(lastImportedId);
      const choices = onOpenImportedNote && !autoOpened ? getNoteChoices(workspacePath, result, allExisting) : [];
      const firstAvailable = choices.find((note) => note.available);
      if (onOpenImportedNote && firstAvailable) {
        const choose = (allExisting ? sourcePaths.length : choices.length) > 1;
        const chooseLabel = allExisting ? "externalDrop.chooseExistingNote" : "externalDrop.chooseNote";
        const openLabel = allExisting ? "externalDrop.openExistingNote" : "externalDrop.openNote";
        // Sonner renders cancel as the secondary button when both actions are available.
        if (options.action) options.cancel = options.action;
        options.action = {
          label: t(choose ? chooseLabel : openLabel),
          onClick: (event) => {
            event.currentTarget.blur();
            if (!canOpen()) return;
            if (choose) {
              chooseImportedNote(
                choices,
                (note) => {
                  if (canOpen()) onOpenImportedNote(note.id, note.savedPath);
                },
                allExisting ? "existing" : "imported"
              );
            } else {
              onOpenImportedNote(firstAvailable.id, firstAvailable.savedPath);
            }
          }
        };
      }
      if (hasFilteredImports(workspacePath, result)) {
        const showFiles = {
          label: t("showOtherFiles"),
          onClick: () => {
            if (!isCurrentWorkspace()) return;
            setFileFilter(workspacePath, allFiles);
            destination?.reveal?.(destination.id);
          }
        };
        if (firstAvailable) options.cancel = showFiles;
        else options.action = showFiles;
      }
      if (allExisting) {
        toast.info(t("externalDrop.alreadyInWorkspace"), options);
        return;
      }
      const message = t(skippedCount > 0 ? "externalDrop.importSuccessWithSkipped" : "externalDrop.importSuccess", {
        count: result.importedCount,
        skippedCount,
        context: destination ? "folder" : undefined,
        folder: destination?.name
      });
      toast.success(message, options);
    },
    onHoverChange: hasImportHandler ? onHoverChange : undefined
  });

  return {
    cancelPendingAutoOpen,
    isFileDropHover: hasImportHandler ? isFileDropHover : false,
    destinationHint:
      hasImportHandler && isMarkdownDropHover && destination
        ? t("externalDrop.hoverDestination", { folder: destination.name })
        : undefined,
    isImportingExternal: hasImportHandler ? isDropping : false,
    dragHandlers: hasImportHandler ? dragHandlers : undefined
  };
}
