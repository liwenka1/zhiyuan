import {
  ChevronRight,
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

import { MAX_WORKSPACE_DEPTH } from "@shared/workspace-policy";
import { useFolderTree } from "../hooks/use-folder-tree";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/app/list-row";
import { useExternalMarkdownDrop, type MarkdownDropResult, type OpenImportedNote } from "@/hooks";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { parentFolderId } from "@/lib/workspace-paths";
import type { Folder as FolderItem } from "@/types";

import { useTranslation } from "react-i18next";
import { useState, useEffect, useCallback, type ReactNode } from "react";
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
  folder,
  onNavigate,
  expanded,
  onToggleFolder,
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
  onNavigate: (key: string) => void;
  folder?: FolderItem;
  expanded?: boolean;
  onToggleFolder?: (id: string, recursive?: boolean) => void;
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
  const { t } = useTranslation("sidebar");
  const depth = folderId ? folderId.split("/").length - 1 : 0;
  const indent = Math.min(14 * depth, 66);
  const {
    setNodeRef: setDragRef,
    listeners,
    isDragging
  } = useDraggable({
    id: `directory-${folderId}`,
    disabled: !folder,
    data: { folder }
  });
  const [isHovered, setIsHovered] = useState(false);
  const { ref: forwardedRef, ...restContainerProps } = containerProps as React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  };
  const { setNodeRef, isOver } = useDroppable({
    id: FOLDER_DROP_PREFIX + (folderId ?? "")
  });
  const { isFileDropHover, destinationHint, dragHandlers } = useExternalMarkdownDrop({
    onOpenImportedNote,
    onImportExternalMarkdownFiles:
      onImportExternalMarkdownFiles && ((paths) => onImportExternalMarkdownFiles(paths, folderId)),
    destination: { id: folderId, name: destinationName, reveal: onRevealFolder }
  });
  useEffect(() => {
    if ((!isOver && !isFileDropHover) || isDragging || !folderId || expanded || !onToggleFolder) return;
    const timer = window.setTimeout(() => onToggleFolder(folderId), 550);
    return () => window.clearTimeout(timer);
  }, [isOver, isFileDropHover, isDragging, folderId, expanded, onToggleFolder]);

  const refCallback = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el);
      setComposedRef(forwardedRef, el);
    },
    [forwardedRef, setNodeRef]
  );

  function handleClick(event: React.MouseEvent<HTMLButtonElement>, target: "arrow" | "row") {
    // 双击时第二次点击不再反向切换。箭头只控制展开状态，保留当前目录筛选。
    if (event.detail > 1) return;
    if (folderId) onToggleFolder?.(folderId, event.altKey);
    if (target === "row") onSelectFolder();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    onNavigate(event.key);
  }

  return (
    <div ref={refCallback} {...restContainerProps} {...dragHandlers} className="relative">
      {onToggleFolder && folderId && (
        <button
          className="text-muted-foreground hover:text-foreground hover:bg-foreground/10 absolute top-1.5 z-20 flex h-6 w-5 items-center justify-center rounded"
          style={{ left: indent + 1 }}
          aria-label={t(expanded ? "collapse" : "expand", { name: label })}
          aria-expanded={expanded}
          onClick={(event) => handleClick(event, "arrow")}
          onKeyDown={handleKeyDown}
        >
          <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
        </button>
      )}
      <ListRow
        ref={setDragRef}
        {...listeners}
        style={{ paddingLeft: folderId ? indent + 22 : 10 }}
        onKeyDown={handleKeyDown}
        aria-expanded={onToggleFolder ? expanded : undefined}
        aria-current={isSelected || undefined}
        data-folder-id={folderId ?? ""}
        data-selected-folder={isSelected || undefined}
        data-file-drop-hover={isFileDropHover || undefined}
        aria-label={destinationHint}
        aria-description={folderId?.includes("/") ? folderId : undefined}
        hovered={isHovered || isOver || isFileDropHover}
        selected={isSelected}
        muted={!isSelected}
        className={cn(
          "focus-visible:ring-ring data-file-drop-hover:outline-primary focus-visible:ring-1 focus-visible:ring-inset data-file-drop-hover:outline-2 data-file-drop-hover:-outline-offset-2 data-file-drop-hover:outline-solid",
          "h-9 gap-1.5 pr-2",
          isDragging && "opacity-45",
          (isOver || isFileDropHover) && "bg-accent ring-ring ring-1 ring-inset"
        )}
        leading={destinationHint ? <FolderInput aria-hidden className="h-4 w-4 shrink-0" /> : leading}
        label={destinationHint ? destinationName : label}
        trailing={destinationHint ? null : trailing}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={(event) => handleClick(event, "row")}
      />
    </div>
  );
}

interface FolderTreeProps {
  folders?: FolderItem[];
  workspacePath?: string;
  selectedFolderId?: string | null;
  totalNoteCount?: number;
  settingsButton: ReactNode;
  onSelectFolder?: (folderId: string | null) => void;
  onRevealFolder?: (folderId: string | null) => boolean;
  onOpenImportedNote?: OpenImportedNote;
  onImportExternalMarkdownFiles?: (paths: string[], folderId: string | null) => Promise<MarkdownDropResult>;
  onCreateFolder?: (parent?: string) => void;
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
  workspacePath,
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
  const isAllSelected = selectedFolderId === null;
  const { root, viewport, rows, items, byParent, expanded, toggle, focusRow } = useFolderTree(
    folders,
    workspacePath,
    selectedFolderId ?? null,
    showFolderSidebar,
    folderRevealRequest
  );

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
          onClick={() => onCreateFolder?.()}
        >
          <FolderPlus className="h-4 w-4" />
        </Button>
      </div>

      {/* 文件夹列表 */}
      <div ref={root} className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-2 pb-1">
          {/* 全部笔记 - 始终显示在最上方 */}
          <DroppableFolderRow
            folderId={null}
            onNavigate={(key) => {
              if (key === "Home") focusRow(-1);
              if (key === "End") focusRow(rows.length - 1);
              if (key === "ArrowDown" || key === "ArrowRight") focusRow(0);
            }}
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
        </div>
        <ScrollArea viewportRef={viewport} className="flex-1 overflow-hidden">
          <div className="relative mx-2" style={{ height: rows.length * 36 + 10 }}>
            {items.map(({ index, start }) => {
              const folder = rows[index];
              const isSelected = selectedFolderId === folder.id;
              const isOpen = byParent.has(folder.id) && expanded.has(folder.id);
              return (
                <div
                  key={folder.id}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${start}px)` }}
                >
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <DroppableFolderRow
                        folderId={folder.id}
                        folder={folder}
                        onNavigate={(key) => {
                          if (key === "Home") focusRow(-1);
                          if (key === "End") focusRow(rows.length - 1);
                          if (key === "ArrowDown") focusRow(index + 1);
                          if (key === "ArrowUp") focusRow(index - 1);
                          if (key === "ArrowRight" && byParent.has(folder.id)) {
                            if (isOpen) focusRow(index + 1);
                            else toggle(folder.id);
                          }
                          if (key === "ArrowLeft") {
                            if (isOpen) toggle(folder.id);
                            else focusRow(rows.findIndex((item) => item.id === parentFolderId(folder.id)));
                          }
                        }}
                        expanded={isOpen}
                        onToggleFolder={byParent.has(folder.id) ? toggle : undefined}
                        isSelected={isSelected}
                        onSelectFolder={() => onSelectFolder?.(folder.id)}
                        onRevealFolder={onRevealFolder}
                        onOpenImportedNote={onOpenImportedNote}
                        onImportExternalMarkdownFiles={onImportExternalMarkdownFiles}
                        leading={
                          folder.isRss ? (
                            <Rss className="h-4 w-4 shrink-0" />
                          ) : isOpen ? (
                            <FolderOpen className="size-4 shrink-0" />
                          ) : (
                            <Folder className="h-4 w-4 shrink-0" />
                          )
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
                      <ContextMenuItem
                        disabled={folder.id.split("/").length >= MAX_WORKSPACE_DEPTH}
                        onClick={() => onCreateFolder?.(folder.id)}
                      >
                        <FolderPlus className="size-4" />
                        <span>{t("contextMenu.newChild")}</span>
                      </ContextMenuItem>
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
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </div>
      <div className="border-divider flex h-12 shrink-0 items-center justify-center border-t px-3">
        {settingsButton}
      </div>
    </div>
  );
}
