import {
  Folder,
  FolderInput,
  FolderPlus,
  FileStack,
  FolderOpen,
  Trash2,
  Pencil,
  Rss,
  RefreshCw,
  Unlink,
  HardDrive,
  ListTree
} from "lucide-react";

import { useDroppable } from "@dnd-kit/core";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/app/list-row";
import { useExternalMarkdownDrop, type MarkdownDropResult, type OpenImportedNote } from "@/hooks";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { joinWorkspacePath } from "@/lib/workspace-paths";
import type { Folder as FolderItem } from "@/types";

import { useTranslation } from "react-i18next";
import { useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { useViewStore } from "@/stores/use-view-store";

const FOLDER_DROP_PREFIX = "folder-";

function setComposedRef<T>(ref: React.Ref<T> | undefined, value: T) {
  if (typeof ref === "function") {
    ref(value);
    return;
  }
  if (ref && "current" in ref) {
    (ref as React.RefObject<T | null>).current = value;
  }
}

function DroppableFolderRow({
  folderId,
  isSelected,
  onSelectFolder,
  onRevealFolder,
  onOpenImportedNote,
  onImportExternalMarkdownFiles,
  leading,
  label,
  destinationName = label,
  trailing,
  ...containerProps
}: {
  folderId: string | null;
  isSelected: boolean;
  onSelectFolder: () => void;
  onRevealFolder?: FolderTreeProps["onRevealFolder"];
  onOpenImportedNote?: FolderTreeProps["onOpenImportedNote"];
  onImportExternalMarkdownFiles?: FolderTreeProps["onImportExternalMarkdownFiles"];
  leading: React.ReactNode;
  label: string;
  destinationName?: string;
  trailing: React.ReactNode | null;
} & React.HTMLAttributes<HTMLDivElement>) {
  const [isHovered, setIsHovered] = useState(false);
  const { ref: forwardedRef, ...restContainerProps } = containerProps as React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  };
  const { setNodeRef, isOver } = useDroppable({
    id: folderId === null ? "workspace-root" : FOLDER_DROP_PREFIX + folderId,
    disabled: folderId === null
  });
  const { isFileDropHover, destinationHint, dragHandlers } = useExternalMarkdownDrop({
    onOpenImportedNote,
    onImportExternalMarkdownFiles:
      onImportExternalMarkdownFiles && ((paths) => onImportExternalMarkdownFiles(paths, folderId)),
    destination: { id: folderId, name: destinationName, reveal: onRevealFolder }
  });
  const refCallback = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el);
      setComposedRef(forwardedRef, el);
    },
    [forwardedRef, setNodeRef]
  );

  return (
    <div ref={refCallback} {...restContainerProps} {...dragHandlers}>
      <ListRow
        data-selected-folder={isSelected || undefined}
        data-file-drop-hover={isFileDropHover || undefined}
        aria-label={destinationHint}
        layoutId="hover-bg"
        hovered={isHovered || isOver || isFileDropHover}
        selected={isSelected}
        muted={!isSelected}
        className={cn(
          "focus-visible:ring-ring data-file-drop-hover:outline-primary focus-visible:ring-1 focus-visible:ring-inset data-file-drop-hover:outline-2 data-file-drop-hover:-outline-offset-2 data-file-drop-hover:outline-solid",
          isOver && "bg-accent"
        )}
        leading={destinationHint ? <FolderInput aria-hidden className="h-4 w-4 shrink-0" /> : leading}
        label={destinationHint ? destinationName : label}
        trailing={destinationHint ? null : trailing}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={onSelectFolder}
      />
    </div>
  );
}

interface FolderTreeProps {
  folders?: FolderItem[];
  selectedFolderId?: string | null;
  totalNoteCount?: number;
  settingsButton: ReactNode;
  onSelectFolder?: (folderId: string | null) => void;
  onRevealFolder?: (folderId: string | null) => boolean;
  onOpenImportedNote?: OpenImportedNote;
  onImportExternalMarkdownFiles?: (paths: string[], folderId: string | null) => Promise<MarkdownDropResult>;
  onCreateFolder?: () => void;
  onImportRss?: () => void;
  onUpdateRss?: (folder: FolderItem) => void;
  onUnsubscribeRss?: (folder: FolderItem) => void;
  onShowFolderInExplorer?: (folder: FolderItem) => void;
  onCopyFolderRelativePath?: (folder: FolderItem) => void | Promise<void>;
  onCopyFolderAbsolutePath?: (folder: FolderItem) => void | Promise<void>;
  onDeleteFolder?: (folder: FolderItem) => void;
  onRenameFolder?: (folder: FolderItem) => void;
}

export function FolderTree({
  folders = [],
  selectedFolderId,
  totalNoteCount = 0,
  settingsButton,
  onSelectFolder,
  onRevealFolder,
  onOpenImportedNote,
  onImportExternalMarkdownFiles,
  onCreateFolder,
  onImportRss,
  onUpdateRss,
  onUnsubscribeRss,
  onShowFolderInExplorer,
  onCopyFolderRelativePath,
  onCopyFolderAbsolutePath,
  onDeleteFolder,
  onRenameFolder
}: FolderTreeProps) {
  const { t } = useTranslation("sidebar");
  const showOtherFiles = useViewStore((state) => state.showOtherFiles);
  const showFolderSidebar = useViewStore((state) => state.showFolderSidebar);
  const folderRevealRequest = useViewStore((state) => state.folderRevealRequest);
  const folderListRef = useRef<HTMLDivElement>(null);
  const lastFolderRevealRequest = useRef(folderRevealRequest);
  // 是否选中「全部笔记」
  const isAllSelected = selectedFolderId === null;

  useEffect(() => {
    const shouldFocus = lastFolderRevealRequest.current !== folderRevealRequest;
    lastFolderRevealRequest.current = folderRevealRequest;
    if (!showFolderSidebar) return;
    const selectedFolder = folderListRef.current?.querySelector<HTMLButtonElement>("[data-selected-folder]");
    selectedFolder?.scrollIntoView({ block: "nearest" });
    if (shouldFocus) selectedFolder?.focus({ preventScroll: true });
  }, [selectedFolderId, showFolderSidebar, folderRevealRequest]);

  useEffect(() => {
    const handleCreate = () => onCreateFolder?.();
    const handleImportRss = () => onImportRss?.();
    window.addEventListener("app:open-create-folder", handleCreate);
    window.addEventListener("app:open-rss-import", handleImportRss);
    return () => {
      window.removeEventListener("app:open-create-folder", handleCreate);
      window.removeEventListener("app:open-rss-import", handleImportRss);
    };
  }, [onCreateFolder, onImportRss]);

  const renderRssActions = (subscription: FolderItem) => (
    <>
      <ContextMenuItem onClick={() => onUpdateRss?.(subscription)}>
        <RefreshCw className="h-4 w-4" />
        <span>{t("contextMenu.updateRss")}</span>
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onUnsubscribeRss?.(subscription)}>
        <Unlink className="h-4 w-4" />
        <span>{t("contextMenu.unsubscribeRss")}</span>
      </ContextMenuItem>
    </>
  );

  return (
    <div
      className={cn(
        "@container/folders flex h-full flex-col transition-opacity duration-200",
        showFolderSidebar ? "opacity-100" : "pointer-events-none opacity-0"
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-end gap-2 px-3 pl-11 @max-[120px]/folders:gap-1 @max-[120px]/folders:pr-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 shrink-0 p-0 @max-[120px]/folders:w-6"
          aria-label={t("importRss")}
          onClick={onImportRss}
        >
          <Rss className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 shrink-0 p-0 @max-[120px]/folders:w-6"
          aria-label={t("newFolder")}
          onClick={onCreateFolder}
        >
          <FolderPlus className="h-4 w-4" />
        </Button>
      </div>

      {/* 文件夹列表 */}
      <ScrollArea className="flex-1 overflow-hidden">
        <div ref={folderListRef} className="space-y-0.5 px-2 pb-3">
          {/* 全部笔记 - 始终显示在最上方 */}
          <DroppableFolderRow
            folderId={null}
            isSelected={isAllSelected}
            leading={<FileStack className="h-4 w-4 shrink-0" />}
            label={t(showOtherFiles ? "allFiles" : "allNotes")}
            destinationName={t("workspaceRoot")}
            onRevealFolder={onRevealFolder}
            onOpenImportedNote={onOpenImportedNote}
            onImportExternalMarkdownFiles={onImportExternalMarkdownFiles}
            trailing={<span className="text-tertiary-foreground text-xs tabular-nums">{totalNoteCount}</span>}
            onSelectFolder={() => onSelectFolder?.(null)}
          />

          {/* 文件夹列表 */}
          <div className="space-y-0.5">
            {folders.map((folder) => {
              const isSelected = selectedFolderId === folder.id;
              return (
                <ContextMenu key={folder.id}>
                  <ContextMenuTrigger asChild>
                    <DroppableFolderRow
                      folderId={folder.id}
                      isSelected={isSelected}
                      onSelectFolder={() => onSelectFolder?.(folder.id)}
                      onRevealFolder={onRevealFolder}
                      onOpenImportedNote={onOpenImportedNote}
                      onImportExternalMarkdownFiles={onImportExternalMarkdownFiles}
                      leading={
                        folder.isRss ? <Rss className="h-4 w-4 shrink-0" /> : <Folder className="h-4 w-4 shrink-0" />
                      }
                      label={folder.name}
                      trailing={
                        folder.noteCount !== undefined ? (
                          <span className="text-tertiary-foreground text-xs tabular-nums">{folder.noteCount}</span>
                        ) : null
                      }
                    />
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem onClick={() => onShowFolderInExplorer?.(folder)}>
                      <FolderOpen className="h-4 w-4" />
                      <span>{t("contextMenu.showInExplorer")}</span>
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem onClick={() => void onCopyFolderRelativePath?.(folder)}>
                      <ListTree className="h-4 w-4" />
                      <span>{t("contextMenu.copyRelativePath")}</span>
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => void onCopyFolderAbsolutePath?.(folder)}>
                      <HardDrive className="h-4 w-4" />
                      <span>{t("contextMenu.copyAbsolutePath")}</span>
                    </ContextMenuItem>
                    {folder.isRss && (
                      <>
                        <ContextMenuSeparator />
                        {renderRssActions(folder)}
                      </>
                    )}
                    {!!folder.nestedRssPaths?.length && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuSub>
                          <ContextMenuSubTrigger className="gap-2">
                            <Rss className="h-4 w-4 shrink-0" />
                            <span>{t("contextMenu.rssSubscriptions")}</span>
                          </ContextMenuSubTrigger>
                          <ContextMenuSubContent>
                            {folder.nestedRssPaths.map((relativePath) => {
                              const id = `${folder.id}/${relativePath}`;
                              return (
                                <ContextMenuGroup key={id}>
                                  <ContextMenuLabel className="max-w-64 truncate" title={relativePath}>
                                    {relativePath}
                                  </ContextMenuLabel>
                                  {renderRssActions({
                                    id,
                                    name: id,
                                    path: folder.path ? joinWorkspacePath(folder.path, relativePath) : undefined,
                                    isRss: true
                                  })}
                                </ContextMenuGroup>
                              );
                            })}
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                      </>
                    )}
                    <ContextMenuSeparator />
                    <ContextMenuItem onClick={() => onRenameFolder?.(folder)}>
                      <Pencil className="h-4 w-4" />
                      <span>{t("contextMenu.rename")}</span>
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem onClick={() => onDeleteFolder?.(folder)}>
                      <Trash2 className="h-4 w-4" />
                      <span>{t("contextMenu.deleteFolder")}</span>
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </div>
        </div>
      </ScrollArea>
      <div className="border-divider flex h-12 shrink-0 items-center justify-center border-t px-3">
        {settingsButton}
      </div>
    </div>
  );
}
