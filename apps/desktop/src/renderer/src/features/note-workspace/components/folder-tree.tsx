import { ActionHint } from "@/components/app/action-hint";
import { AddKnowledge } from "@/features/knowledge/navigation";
import { GitMark } from "@/features/git/git-marks";
import {
  MessageSquarePlus,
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

import { openReview } from "@/features/collaboration/entry";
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
import { useEffect, useCallback } from "react";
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
  hiddenSelection,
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
  hiddenSelection?: string;
  onSelectFolder: () => void;
  onRevealFolder?: FolderTreeProps["onRevealFolder"];
  onOpenImportedNote?: FolderTreeProps["onOpenImportedNote"];
  onImportExternalMarkdownFiles?: FolderTreeProps["onImportExternalMarkdownFiles"];
  leading: React.ReactNode;
  label: string;
  destinationName?: string;
  trailing: React.ReactNode | null;
} & React.HTMLAttributes<HTMLDivElement>) {
  const { t, i18n } = useTranslation("sidebar");
  const hiddenTotal = folder?.noteCount === 0 && folder.unfilteredCount;
  const hint = hiddenTotal
    ? label + (i18n.language.startsWith("zh") ? " · 符合筛选 0，共 " + hiddenTotal : " · 0 matching of " + hiddenTotal)
    : undefined;
  const depth = folderId ? folderId.split("/").length - 1 : 0;
  const indent = `min(${depth} * var(--tree-step), 66px)`;
  const {
    setNodeRef: setDragRef,
    listeners,
    isDragging
  } = useDraggable({
    id: `directory-${folderId}`,
    disabled: !folder,
    data: { folder }
  });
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

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    onNavigate(event.key);
  }

  return (
    <div
      ref={refCallback}
      {...restContainerProps}
      {...dragHandlers}
      className="hover:bg-row-hover relative rounded-md [--tree-step:14px] [--tree-toggle:22px] @max-[176px]/folders:[--tree-step:7px] @max-[176px]/folders:[--tree-toggle:18px] @max-[142px]/folders:[--tree-step:5px]"
    >
      {onToggleFolder && folderId && (
        <button
          type="button"
          className="text-muted-foreground absolute inset-y-0 z-20 flex items-center justify-center"
          style={{ left: indent, width: "var(--tree-toggle)" }}
          aria-label={t(expanded ? "collapse" : "expand", { name: label })}
          aria-expanded={expanded}
          onClick={(event) => onToggleFolder(folderId, event.altKey)}
          onKeyDown={handleKeyDown}
        >
          <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
        </button>
      )}
      <ActionHint label={hint ?? ""}>
        <ListRow
          ref={setDragRef}
          {...listeners}
          style={{ paddingLeft: `calc(${indent} + var(--tree-toggle))` }}
          onKeyDown={handleKeyDown}
          aria-current={isSelected || undefined}
          data-folder-id={folderId ?? ""}
          data-selected-folder={isSelected || undefined}
          data-contains-selection={hiddenSelection ? true : undefined}
          data-file-drop-hover={isFileDropHover || undefined}
          aria-label={destinationHint || hint}
          aria-description={
            hiddenSelection
              ? t("containsSelection", { name: hiddenSelection })
              : folderId?.includes("/")
                ? folderId
                : undefined
          }
          selected={isSelected}
          muted={!isSelected}
          className={cn(
            "focus-visible:ring-ring data-file-drop-hover:outline-primary focus-visible:ring-1 focus-visible:ring-inset data-file-drop-hover:outline-2 data-file-drop-hover:-outline-offset-2 data-file-drop-hover:outline-solid",
            "h-9 gap-1.5 pr-2 @max-[160px]/folders:gap-1 @max-[160px]/folders:pr-1",
            isDragging && "opacity-45",
            (isOver || isFileDropHover) && "bg-selection ring-ring ring-1 ring-inset"
          )}
          labelClassName="@max-[142px]/folders:text-[13px]"
          leadingClassName={cn(
            "@max-[142px]/folders:hidden",
            !destinationHint && (isSelected || hiddenSelection) && "text-primary",
            !destinationHint && hiddenSelection && !folder?.isRss && "[&>svg]:fill-primary/15"
          )}
          leading={destinationHint ? <FolderInput aria-hidden className="h-4 w-4 shrink-0" /> : leading}
          label={destinationHint ? destinationName : label}
          trailing={destinationHint ? null : trailing}
          onClick={onSelectFolder}
        />
      </ActionHint>
    </div>
  );
}

interface FolderTreeProps {
  folders?: FolderItem[];
  workspacePath?: string;
  selectedFolderId?: string | null;
  totalNoteCount?: number;
  notesOnly?: boolean;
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
  notesOnly = true,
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
        <ActionHint shortcut="importRss">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 shrink-0 p-0 @max-[120px]/folders:w-6"
            aria-label={t("importRss")}
            onClick={onImportRss}
          >
            <Rss className="h-4 w-4" />
          </Button>
        </ActionHint>
        <ActionHint shortcut="createFolder">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 shrink-0 p-0 @max-[120px]/folders:w-6"
            aria-label={t("newFolder")}
            onClick={() => onCreateFolder?.()}
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
        </ActionHint>
      </div>

      {/* 文件夹列表 */}
      <div ref={root} className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-2 pb-1 @max-[176px]/folders:px-1">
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
            label={t(notesOnly ? "allNotes" : "allFiles")}
            destinationName={t("workspaceRoot")}
            onRevealFolder={onRevealFolder}
            onOpenImportedNote={onOpenImportedNote}
            onImportExternalMarkdownFiles={onImportExternalMarkdownFiles}
            trailing={<span className="text-tertiary-foreground text-xs tabular-nums">{totalNoteCount}</span>}
            onSelectFolder={() => onSelectFolder?.(null)}
          />
        </div>
        <ScrollArea viewportRef={viewport} className="flex-1 overflow-hidden">
          <div className="relative mx-2 @max-[176px]/folders:mx-1" style={{ height: rows.length * 36 + 10 }}>
            {items.map(({ index, start }) => {
              const folder = rows[index];
              const isSelected = selectedFolderId === folder.id;
              const isOpen = byParent.has(folder.id) && expanded.has(folder.id);
              // 只标记可见的折叠祖先，选中项和文件列表仍然属于原目录。
              const hiddenSelection =
                !isOpen && selectedFolderId?.startsWith(folder.id + "/") ? selectedFolderId : undefined;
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
                        hiddenSelection={hiddenSelection}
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
                            <span className="text-tertiary-foreground flex items-center gap-1.5 text-xs tabular-nums">
                              <GitMark folder={folder.id} />
                              {folder.noteCount === 0 && folder.unfilteredCount ? (
                                <span data-filtered-count>0/{folder.unfilteredCount}</span>
                              ) : (
                                folder.noteCount
                              )}
                            </span>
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
                      <ContextMenuItem data-collaborate-folder onClick={() => openReview(folder.id)}>
                        <MessageSquarePlus className="size-4" />
                        <span>{t("editor:collaboration.title")}</span>
                      </ContextMenuItem>
                      <AddKnowledge folder={folder.id} />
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
                      <ContextMenuItem variant="destructive" onClick={() => onDeleteFolder?.(folder)}>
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
    </div>
  );
}
