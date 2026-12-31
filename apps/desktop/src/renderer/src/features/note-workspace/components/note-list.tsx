import { ActionHint } from "@/components/app/action-hint";
import { Tooltip } from "@base-ui/react/tooltip";
import { AddKnowledge } from "@/features/knowledge/navigation";
import { useViewStore } from "@/stores/use-view-store";
import { isAttachment } from "@shared/workspace-files";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { GitMark, useGitMarks } from "@/features/git/git-marks";
import { FunnelX, Inbox, SquarePen, Pin, Trash2, Copy, Volume2, FilePlus2, HardDrive, ListTree } from "lucide-react";
import { motion } from "motion/react";
import { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ListRow } from "@/components/app/list-row";
import { DropHoverMask } from "@/components/app";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { useDraggable } from "@dnd-kit/core";
import { useFolderStore, useNoteStore, useWorkspaceStore } from "@/stores";
import { CollaborateFiles, FileMenuItems, type FileMenuActions } from "@/components/app/file-menu-items";
import {
  useExternalMarkdownDrop,
  type MarkdownDropDestination,
  type MarkdownDropResult,
  type OpenImportedNote
} from "@/hooks";
import { workspaceIpc } from "@/ipc";
import { toast } from "sonner";
import { useFileListLayout } from "../hooks/use-file-list-preferences";
import { useLocalDay } from "../hooks/use-local-day";
import { distinguishingPaths } from "../lib/file-labels";
import { createFileDateFormatter } from "../lib/file-date";
import { defaultFileSort, type FileSort } from "../lib/file-sort";
import { FileSortMenu } from "./file-sort-menu";
import { FileFilterMenu, type FileFilterMenuProps } from "./file-filter-menu";
import { allFiles, onlyMarkdown } from "@/lib/file-filter";

interface Note {
  id: string;
  title: string;
  filePath?: string;
  createdAt?: string;
  updatedAt?: string;
  isPinned?: boolean;
}

const NOTE_DRAG_PREFIX = "note-";
const LIST_BOTTOM_PADDING = 12;

function setComposedRef<T>(ref: React.Ref<T> | undefined, value: T) {
  if (typeof ref === "function") {
    ref(value);
    return;
  }
  if (ref && "current" in ref) {
    (ref as React.RefObject<T | null>).current = value;
  }
}

function DraggableNoteRow({
  note,
  virtualRowIndex,
  virtualRowStart,
  onDraggingChange,
  children,
  className: containerClassName,
  style: containerStyle,
  ...containerProps
}: {
  note: Note;
  virtualRowIndex: number;
  virtualRowStart: number;
  onDraggingChange?: (note: Note, isDragging: boolean) => void;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const { ref: forwardedRef, ...restContainerProps } = containerProps as React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  };
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: NOTE_DRAG_PREFIX + note.id,
    data: { noteId: note.id }
  });
  const refCallback = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el);
      setComposedRef(forwardedRef, el);
    },
    [forwardedRef, setNodeRef]
  );
  const style: React.CSSProperties = {
    ...(containerStyle as React.CSSProperties),
    transform: `translateY(${virtualRowStart}px)`,
    opacity: isDragging ? 0.25 : 1
  };

  useEffect(() => {
    onDraggingChange?.(note, isDragging);
  }, [isDragging, note, onDraggingChange]);

  return (
    <div
      ref={refCallback}
      data-index={virtualRowIndex}
      data-note-item="true"
      className={cn("absolute right-0 left-0 px-2", isDragging ? "cursor-grabbing" : "cursor-grab", containerClassName)}
      style={style}
      {...restContainerProps}
      {...listeners}
      {...attributes}
    >
      {children}
    </div>
  );
}

export interface NoteListSelection {
  noteIds: string[];
  anchorId: string | null;
}

interface NoteListProps extends FileMenuActions {
  notes?: Note[];
  fileSort?: FileSort;
  filter?: FileFilterMenuProps & { hiddenCount: number; temporaryId?: string };
  onFileSortChange?: (sort: FileSort) => void;
  selectedNoteId?: string;
  selectedNoteIds?: string[];
  selectionAnchorId?: string | null;
  onSelectNote?: (noteId: string) => void;
  onCreateNote?: () => void;
  onCreateFromUrl?: () => void;
  onCopyNotesRelativePaths?: (noteIds: string[]) => void | Promise<void>;
  onCopyNotesAbsolutePaths?: (noteIds: string[]) => void | Promise<void>;
  onDeleteNotes?: (noteIds: string[]) => void | Promise<void>;
  onDuplicateNotes?: (noteIds: string[]) => void | Promise<void>;
  onPinNotes?: (noteIds: string[]) => void | Promise<void>;
  importDestination?: MarkdownDropDestination;
  onImportExternalMarkdownFiles?: (sourcePaths: string[]) => Promise<MarkdownDropResult>;
  onOpenImportedNote?: OpenImportedNote;
  onSelectionChange?: (selection: NoteListSelection) => void;
}

export function NoteList({
  notes = [],
  fileSort = defaultFileSort,
  filter,
  onFileSortChange,
  selectedNoteId,
  selectedNoteIds = [],
  selectionAnchorId = null,
  onSelectNote,
  onCreateNote,
  onCreateFromUrl,
  onCopyNotesRelativePaths,
  onCopyNotesAbsolutePaths,
  onDeleteNotes,
  onDuplicateNotes,
  onPinNotes,
  importDestination,
  onImportExternalMarkdownFiles,
  onOpenImportedNote,
  onSelectionChange,
  ...fileActions
}: NoteListProps) {
  const git = useGitMarks();
  const { t, i18n } = useTranslation("note");
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const { layout, setLayout } = useFileListLayout(workspacePath);
  const compact = layout === "compact";
  const today = useLocalDay(!compact);
  const formatDate = useMemo(
    () => (compact ? null : createFileDateFormatter(today, i18n.language, t("yesterday"))),
    [compact, today, i18n.language, t]
  );
  const rowHeight = compact ? 36 : 55;
  const notesOnly = !filter || onlyMarkdown(filter.value);
  const folderId = useFolderStore((state) => state.selectedFolderId);
  const includeChildren = useFolderStore((state) => state.includeChildren);
  const toggleChildren = useFolderStore((state) => state.toggleChildren);
  const hasChildren = useFolderStore(
    (state) => !!folderId && state.folders.some((item) => item.id.startsWith(`${folderId}/`))
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const playingNoteIds = useNoteStore((state) => state.playingNoteIds);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const dragOutSessionRef = useRef<{
    activeNote: Note | null;
    dragOutStarted: boolean;
  }>({
    activeNote: null,
    dragOutStarted: false
  });
  const { isFileDropHover, destinationHint, isImportingExternal, dragHandlers } = useExternalMarkdownDrop({
    destination: importDestination,
    onImportExternalMarkdownFiles,
    onOpenImportedNote
  });

  useEffect(() => {
    const handleCreateFromUrl = () => onCreateFromUrl?.();
    const handleCreateNote = () => onCreateNote?.();
    window.addEventListener("app:open-url-create", handleCreateFromUrl);
    window.addEventListener("app:open-create-note", handleCreateNote);
    return () => {
      window.removeEventListener("app:open-url-create", handleCreateFromUrl);
      window.removeEventListener("app:open-create-note", handleCreateNote);
    };
  }, [onCreateFromUrl, onCreateNote]);

  const parentRef = useRef<HTMLDivElement>(null);
  const selectedSet = useMemo(() => new Set(selectedNoteIds), [selectedNoteIds]);
  const paths = useMemo(() => distinguishingPaths(notes), [notes]);
  const notesById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);

  const handleSelectRange = useCallback(
    (targetNoteId: string) => {
      const anchorId = selectionAnchorId ?? selectedNoteId ?? selectedNoteIds[0] ?? targetNoteId;
      const orderedIds = notes.map((note) => note.id);
      const startIndex = orderedIds.indexOf(anchorId);
      const endIndex = orderedIds.indexOf(targetNoteId);
      if (startIndex === -1 || endIndex === -1) {
        onSelectionChange?.({ noteIds: [targetNoteId], anchorId: targetNoteId });
        return;
      }
      const [from, to] = startIndex <= endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
      const rangeIds = orderedIds.slice(from, to + 1);
      onSelectionChange?.({ noteIds: rangeIds, anchorId });
    },
    [notes, onSelectionChange, selectedNoteId, selectedNoteIds, selectionAnchorId]
  );

  const handleNotePointerDown = useCallback(
    (note: Note, event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      if (event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (selectedSet.has(note.id)) return;
      onSelectionChange?.({ noteIds: [note.id], anchorId: note.id });
    },
    [onSelectionChange, selectedSet]
  );

  const handleNoteClick = useCallback(
    (note: Note, event: React.MouseEvent<HTMLButtonElement>) => {
      if (event.shiftKey) {
        handleSelectRange(note.id);
        event.preventDefault();
        return;
      }

      if (event.metaKey || event.ctrlKey) {
        const isCurrentSelectedVisible = selectedNoteId ? notes.some((item) => item.id === selectedNoteId) : false;
        const baseSelectedIds =
          selectedNoteIds.length > 0
            ? selectedNoteIds
            : isCurrentSelectedVisible && selectedNoteId
              ? [selectedNoteId]
              : [];
        const baseSet = new Set(baseSelectedIds);
        const nextSelected = baseSet.has(note.id)
          ? baseSelectedIds.filter((id) => id !== note.id)
          : [...baseSelectedIds, note.id];
        onSelectionChange?.({ noteIds: nextSelected, anchorId: note.id });
        event.preventDefault();
        return;
      }

      onSelectionChange?.({ noteIds: [note.id], anchorId: note.id });
      onSelectNote?.(note.id);
    },
    [handleSelectRange, notes, onSelectNote, onSelectionChange, selectedNoteId, selectedNoteIds]
  );

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || rootRef.current?.closest("[inert]")) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[data-file-sort-menu], [data-file-filter-menu], [data-slot=context-menu-content]")
      )
        return;
      onSelectionChange?.({ noteIds: [], anchorId: null });
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onSelectionChange]);

  useEffect(() => {
    const handleDocumentMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (selectedNoteIds.length === 0) return;
      const root = rootRef.current;
      if (!root || root.closest("[inert]")) return;
      const target = event.target as Node | null;
      const targetElement = event.target instanceof Element ? event.target : null;
      if (targetElement?.closest('[data-slot^="context-menu"], [data-workspace-nav]')) return;
      if (target && root.contains(target)) {
        if (targetElement?.closest('[data-note-item="true"], [data-file-sort-trigger], [data-file-filter-trigger]'))
          return;
      }
      onSelectionChange?.({ noteIds: [], anchorId: null });
    };

    document.addEventListener("mousedown", handleDocumentMouseDown, true);
    return () => document.removeEventListener("mousedown", handleDocumentMouseDown, true);
  }, [onSelectionChange, selectedNoteIds.length]);

  const handleNoteDraggingChange = useCallback((note: Note, isDragging: boolean) => {
    if (isDragging) {
      dragOutSessionRef.current.activeNote = note;
      dragOutSessionRef.current.dragOutStarted = false;
      return;
    }

    const currentNoteId = dragOutSessionRef.current.activeNote?.id;
    if (currentNoteId === note.id) {
      dragOutSessionRef.current.activeNote = null;
      dragOutSessionRef.current.dragOutStarted = false;
    }
  }, []);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const { activeNote, dragOutStarted } = dragOutSessionRef.current;
      if (!activeNote?.filePath || dragOutStarted) return;
      const shouldStartDragOut =
        event.clientX <= 0 ||
        event.clientY <= 0 ||
        event.clientX >= window.innerWidth - 1 ||
        event.clientY >= window.innerHeight - 1;
      if (!shouldStartDragOut) return;

      dragOutSessionRef.current.dragOutStarted = true;
      const paths = selectedSet.has(activeNote.id)
        ? selectedNoteIds.flatMap((id) => notesById.get(id)?.filePath ?? [])
        : [];
      void workspaceIpc.startDragOut(paths.length > 1 ? paths : activeNote.filePath).catch(() => {
        dragOutSessionRef.current.dragOutStarted = false;
        toast.error(t("errors.dragOutFailed"));
      });
    };

    const handlePointerUp = () => {
      dragOutSessionRef.current.activeNote = null;
      dragOutSessionRef.current.dragOutStarted = false;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [t, selectedSet, selectedNoteIds, notesById]);

  // 布局变化时刷新虚拟行的尺寸缓存，文件自身的 React key 保持不变。
  const getItemKey = useCallback((index: number) => `${layout}:${notes[index].id}`, [layout, notes]);
  const folderRevealRequest = useViewStore((state) => state.folderRevealRequest);
  const timeField = fileSort.field === "createdAt" ? "createdAt" : "updatedAt";

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: notes.length,
    getItemKey,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 6
  });

  // 按首个可见文件及行内滚动比例换算位置。已滚到底时保留末行。
  const previousHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    const before = previousHeight.current;
    previousHeight.current = rowHeight;
    const viewport = parentRef.current;
    if (!viewport || before === rowHeight) return;
    const offset = rowVirtualizer.scrollOffset ?? viewport.scrollTop;
    const atBottom = offset > 0 && offset + viewport.clientHeight >= notes.length * before + LIST_BOTTOM_PADDING - 1;
    viewport.scrollTop = atBottom ? viewport.scrollHeight : (offset / before) * rowHeight;
  }, [rowHeight, rowVirtualizer, notes.length]);

  // Wait until rows have their new keys. Earlier scrolls can be undone by the previous size corrections.
  useLayoutEffect(() => {
    if (parentRef.current?.scrollTop) parentRef.current.scrollTop = 0;
  }, [fileSort.field, fileSort.direction, filter?.value]);

  // A workspace match can switch folders and mount a new list. Wait for the initial sort and
  // viewport measurements so that the reset to the first row cannot undo the reveal.
  const lastReveal = useRef(0);
  useLayoutEffect(() => {
    if (!folderRevealRequest || lastReveal.current === folderRevealRequest) return;
    if (useViewStore.getState().focusRevealedFolder || !selectedNoteId) return;
    const index = notes.findIndex((note) => note.id === selectedNoteId);
    if (index < 0) return;
    const frame = requestAnimationFrame(() => {
      lastReveal.current = folderRevealRequest;
      rowVirtualizer.scrollToIndex(index, { align: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [folderRevealRequest, notes, rowVirtualizer, selectedNoteId]);

  return (
    <div ref={rootRef} className="@container/notes relative flex h-full flex-col" {...dragHandlers}>
      {/* 外部文件拖入时的提示遮罩：作为面板内部子元素，
          会自动跟随面板的位置 / 尺寸变化，无需手动同步坐标 */}
      <DropHoverMask visible={isFileDropHover} hint={destinationHint} bottomGapPx={8} />

      <div className="flex h-12 shrink-0 items-center justify-end gap-2 px-3">
        {hasChildren && (
          <button
            type="button"
            aria-label={t("includeChildren")}
            aria-pressed={includeChildren}
            onClick={() => {
              onSelectionChange?.({ noteIds: [], anchorId: null });
              toggleChildren();
            }}
            className="text-muted-foreground hover:bg-row-hover aria-pressed:bg-selection aria-pressed:text-primary mr-auto flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs @max-[270px]/notes:px-2"
          >
            <ListTree className="size-3.5" />
            <span className="@max-[270px]/notes:hidden">{t(includeChildren ? "includeChildren" : "directOnly")}</span>
          </button>
        )}
        {isImportingExternal && (
          <span role="status" className="text-muted-foreground mr-auto truncate text-xs">
            {t("externalDrop.importingHint")}
          </span>
        )}
        {onFileSortChange && (
          <FileSortMenu sort={fileSort} onChange={onFileSortChange} layout={layout} onLayoutChange={setLayout} />
        )}
        {filter && <FileFilterMenu {...filter} />}
        <ActionHint shortcut="createNoteFromUrl">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 shrink-0 p-0"
            aria-label={t("createFromUrl")}
            onClick={onCreateFromUrl}
          >
            <FilePlus2 className="h-4 w-4" />
          </Button>
        </ActionHint>
        <ActionHint shortcut="createNote">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 shrink-0 p-0"
            aria-label={t("newNote")}
            onClick={onCreateNote}
          >
            <SquarePen className="h-4 w-4" />
          </Button>
        </ActionHint>
      </div>

      {/* 笔记列表 */}
      <div className="relative flex-1 overflow-hidden">
        <ScrollArea className="h-full overflow-hidden" viewportRef={parentRef}>
          {notes.length === 0 ? (
            <motion.div
              className="text-muted-foreground flex flex-col items-center justify-center p-6 text-center select-none"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              <Inbox className="mb-3 h-10 w-10 opacity-20" />
              {filter?.hiddenCount ? (
                <>
                  <p className="text-sm font-medium">{t("filter.noMatches")}</p>
                  <p className="mt-1 text-xs">{t("filter.hidden", { count: filter.hiddenCount })}</p>
                  <Button
                    data-show-all-files
                    size="xs"
                    variant="outline"
                    className="mt-3"
                    onClick={() => filter.onChange(allFiles)}
                  >
                    {t("showOtherFiles")}
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">{t(notesOnly ? "emptyState.noNotes" : "emptyState.noFiles")}</p>
                  <p className="text-tertiary-foreground mt-1 text-xs">
                    {t(notesOnly ? "emptyState.createOrSelect" : "emptyState.dropFiles")}
                  </p>
                </>
              )}
            </motion.div>
          ) : (
            <div
              className="px-0"
              style={{ height: rowVirtualizer.getTotalSize() + LIST_BOTTOM_PADDING, position: "relative" }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const note = notes[virtualRow.index];
                if (!note) return null;
                const isSelected = selectedNoteIds.length > 0 ? selectedSet.has(note.id) : selectedNoteId === note.id;
                const temporary = filter?.temporaryId === note.id;
                const isHovered = hoveredId === note.id;
                const contextSelectedIds = selectedSet.has(note.id) ? selectedNoteIds : [note.id];
                const contextSelectedCount = contextSelectedIds.length;
                const isMultiContext = contextSelectedCount > 1;
                const pin = note.isPinned && (
                  <Pin className={cn("size-3", isSelected ? "text-highlight" : "text-highlight/70")} />
                );
                const parent = paths.get(note.id);
                const time = note[timeField];
                const displayTime = time && formatDate?.(time);
                const hasAttachments = contextSelectedIds.some(isAttachment);
                const contextHasUnpinned =
                  !hasAttachments && contextSelectedIds.some((id) => !notesById.get(id)?.isPinned);
                return (
                  <ContextMenu key={note.id}>
                    <ContextMenuTrigger asChild>
                      <DraggableNoteRow
                        note={note}
                        virtualRowIndex={virtualRow.index}
                        virtualRowStart={virtualRow.start}
                        onDraggingChange={handleNoteDraggingChange}
                      >
                        <ActionHint label={parent ? note.id : undefined}>
                          <ListRow
                            layoutId="note-hover-bg"
                            aria-current={selectedNoteId === note.id || undefined}
                            data-temporary-file={temporary || undefined}
                            aria-description={
                              temporary
                                ? note.id + " · " + t("filter.temporary")
                                : note.id.includes("/")
                                  ? note.id
                                  : undefined
                            }
                            hovered={isHovered}
                            selected={isSelected}
                            muted={!isSelected}
                            align={compact ? "center" : "start"}
                            style={{ height: rowHeight }}
                            onMouseEnter={() => setHoveredId(note.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onPointerDown={(event) => handleNotePointerDown(note, event)}
                            onClick={(event) => handleNoteClick(note, event)}
                            leadingClassName={compact ? "w-4" : "mt-px w-4 flex-col gap-2"}
                            leading={
                              <>
                                {playingNoteIds.includes(note.id) ? (
                                  <Volume2 className="text-primary size-4 p-px" />
                                ) : (
                                  <WorkspaceFileIcon id={note.id} />
                                )}
                                {!compact && pin}
                              </>
                            }
                            trailing={
                              temporary || git.files.has(note.id) ? (
                                <span className="flex items-center gap-1.5">
                                  {compact && pin}
                                  {temporary && (
                                    <Tooltip.Root>
                                      <Tooltip.Trigger
                                        delay={300}
                                        render={<span className="inline-flex cursor-help" data-temporary-marker />}
                                      >
                                        <FunnelX aria-hidden className="text-muted-foreground size-3.5" />
                                      </Tooltip.Trigger>
                                      <Tooltip.Portal>
                                        <Tooltip.Positioner sideOffset={6} className="z-50">
                                          <Tooltip.Popup
                                            role="tooltip"
                                            className="bg-popover text-popover-foreground ring-foreground/10 max-w-64 rounded-md px-3 py-2 text-xs leading-relaxed shadow-md ring-1"
                                          >
                                            {t("filter.temporary")}
                                          </Tooltip.Popup>
                                        </Tooltip.Positioner>
                                      </Tooltip.Portal>
                                    </Tooltip.Root>
                                  )}
                                  {git.files.has(note.id) && <GitMark file={note.id} />}
                                </span>
                              ) : (
                                compact && pin
                              )
                            }
                            label={note.title}
                            labelClassName={cn(isSelected ? "text-foreground" : "text-muted-foreground")}
                            descriptionClassName={cn(
                              "mt-1.5 flex items-center gap-1 overflow-hidden text-xs leading-tight whitespace-nowrap",
                              isSelected ? "text-muted-foreground" : "text-muted-foreground/80"
                            )}
                            description={
                              !compact && (parent || displayTime) ? (
                                <>
                                  {parent && (
                                    <span className="truncate" data-distinct-path>
                                      {parent}
                                    </span>
                                  )}
                                  {displayTime && (
                                    <time
                                      className="shrink-0"
                                      dateTime={time}
                                      aria-description={t(`sort.${timeField}`)}
                                    >
                                      {parent ? " · " : ""}
                                      {displayTime}
                                    </time>
                                  )}
                                </>
                              ) : null
                            }
                          />
                        </ActionHint>
                      </DraggableNoteRow>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      {parent && !isMultiContext && (
                        <div
                          className="text-muted-foreground max-w-64 px-2 py-1.5 text-xs wrap-anywhere"
                          data-menu-target
                        >
                          {note.id}
                        </div>
                      )}
                      <AddKnowledge files={contextSelectedIds} />
                      {isMultiContext ? (
                        <>
                          <CollaborateFiles ids={contextSelectedIds} />
                          {contextHasUnpinned ? (
                            <>
                              <ContextMenuItem onClick={() => void onPinNotes?.(contextSelectedIds)}>
                                <Pin className="h-4 w-4" />
                                <span>{t("contextMenu.pinSelected", { count: contextSelectedCount })}</span>
                              </ContextMenuItem>
                              <ContextMenuSeparator />
                            </>
                          ) : null}
                          <ContextMenuItem onClick={() => void onDuplicateNotes?.(contextSelectedIds)}>
                            <Copy className="h-4 w-4" />
                            <span>{t("contextMenu.duplicateSelected", { count: contextSelectedCount })}</span>
                          </ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem onClick={() => void onCopyNotesRelativePaths?.(contextSelectedIds)}>
                            <ListTree className="h-4 w-4" />
                            <span>{t("contextMenu.copyRelativePathSelected", { count: contextSelectedCount })}</span>
                          </ContextMenuItem>
                          <ContextMenuItem onClick={() => void onCopyNotesAbsolutePaths?.(contextSelectedIds)}>
                            <HardDrive className="h-4 w-4" />
                            <span>{t("contextMenu.copyAbsolutePathSelected", { count: contextSelectedCount })}</span>
                          </ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            variant="destructive"
                            onClick={() => void onDeleteNotes?.(contextSelectedIds)}
                          >
                            <Trash2 className="h-4 w-4" />
                            <span>{t("contextMenu.deleteSelected", { count: contextSelectedCount })}</span>
                          </ContextMenuItem>
                        </>
                      ) : (
                        <FileMenuItems file={note} {...fileActions} />
                      )}
                    </ContextMenuContent>
                  </ContextMenu>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
