import { KnowledgeWorkspace } from "@/features/knowledge/context";
import { Library } from "@/features/knowledge/library";
import { KnowledgeDetail } from "@/features/knowledge/detail";
import { Folder } from "lucide-react";
import { isAttachment } from "@shared/workspace-files";
import { getWorkspaceRelativePath, joinWorkspacePath } from "@/lib/workspace-paths";
import { indexImportedFiles } from "@/lib/index-imported-files";
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  type Modifier,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors
} from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onlyMarkdown, type FileMetadata } from "@/lib/file-filter";
import { MainLayout } from "@/layouts/main-layout";
import { GitActivity } from "@/features/git/git-activity";
import type { WorkspaceViews } from "@/layouts/workspace-slots";
import { useOperationStore } from "@/stores/note-store/operation-guard";
import { moveNotesInWorkspace } from "../lib/move-notes";
import { ListRow } from "@/components/app/list-row";
import { FolderTree } from "./folder-tree";
import { NoteList, type NoteListSelection } from "./note-list";
import { NoteDialogs } from "./note-dialogs";
import { EditorArea } from "@/features/editor";
import { insertDraggedAttachments } from "@/features/editor/hooks/codemirror-extensions/file-drop";
import { useNoteStore, useFolderStore, useWorkspaceStore } from "@/stores";
import { useWorkspaceInit, useNoteHandlers, useFolderHandlers, useNoteData, useDialogState } from "../hooks";
import { workspaceIpc } from "@/ipc";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { getIndexedExistingNoteIds, type OpenImportedNote } from "@/hooks";

const NOTE_DRAG_PREFIX = "note-";
const FOLDER_DROP_PREFIX = "folder-";
const EDITOR_DROP_OPEN_ID = "editor-drop-open";
const EMPTY_NOTE_SELECTION: NoteListSelection = { noteIds: [], anchorId: null };

/**
 * 笔记工作区
 * 负责：
 * - 组合各个子组件
 * - 协调业务逻辑
 */
export function NoteWorkspace({
  mainOverlay,
  onOpenGit,
  onOpenNote,
  onOpenImportedNote,
  mode,
  navigation,
  views
}: WorkspaceViews & {
  mainOverlay?: ReactNode;
  onOpenGit: () => void;
  onOpenNote: (id: string) => boolean | void;
  onOpenImportedNote?: OpenImportedNote;
}) {
  // 初始化工作区和文件监听
  useWorkspaceInit();

  // Dialog 状态管理
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const workspaceRevision = useWorkspaceStore((state) => state.revision);
  const isLoading = useWorkspaceStore((state) => state.isLoading);
  const isOperationPending = useOperationStore((state) => state.fileOperationCount > 0 || state.closeRequestCount > 0);
  const dialogState = useDialogState();
  const { t } = useTranslation("note");

  // Store 状态
  const selectedFolderId = useFolderStore((state) => state.selectedFolderId);
  const selectedNoteId = useNoteStore((state) => state.selectedNoteId);
  const editorContent = useNoteStore((state) => state.editorContent);
  const openNoteIds = useNoteStore((state) => state.openNoteIds);
  const notes = useNoteStore((state) => state.notes);
  const selectFolder = useFolderStore((state) => state.selectFolder);
  const revealFolder = useFolderStore((state) => state.revealFolder);
  const updateNoteContent = useNoteStore((state) => state.updateNoteContent);

  // 笔记操作 handlers
  const noteHandlers = useNoteHandlers({
    onOpenRenameDialog: dialogState.openRenameNoteDialog,
    onOpenCreateNoteDialog: dialogState.openCreateNoteDialog
  });

  // 文件夹操作 handlers
  const folderHandlers = useFolderHandlers({
    onOpenCreateDialog: dialogState.openCreateFolderDialog,
    onOpenRssImportDialog: dialogState.openRssImportDialog,
    onOpenRenameDialog: dialogState.openRenameFolderDialog
  });

  // 数据派生
  const {
    formattedNotes,
    foldersWithCount,
    totalNoteCount,
    fileSort,
    setFileSort,
    fileFilter,
    setFileFilter,
    getTypeCounts,
    hasHiddenFiles
  } = useNoteData();
  const importDestination =
    selectedFolderId === null
      ? { id: null, name: t("sidebar:workspaceRoot") }
      : foldersWithCount.find((folder) => folder.id === selectedFolderId);
  const [draggingFolder, setDraggingFolder] = useState<string | null>(null);
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [draggingNoteIds, setDraggingNoteIds] = useState<string[]>([]);
  const [noteSelection, setNoteSelection] = useState(EMPTY_NOTE_SELECTION);
  const { noteIds: selectedNoteIds, anchorId: selectionAnchorId } = noteSelection;
  const visibleNoteIds = useMemo(() => new Set(formattedNotes.map((note) => note.id)), [formattedNotes]);

  useEffect(() => {
    const clearNoteSelection = () => setNoteSelection(EMPTY_NOTE_SELECTION);
    const unsubscribeWorkspace = useWorkspaceStore.subscribe((current, previous) => {
      if (current.workspacePath === previous.workspacePath) return;
      setDraggingNoteId(null);
      setDraggingNoteIds([]);
      clearNoteSelection();
    });
    const unsubscribeFolder = useFolderStore.subscribe((current, previous) => {
      if (current.selectedFolderId !== previous.selectedFolderId) clearNoteSelection();
    });
    const unsubscribeNote = useNoteStore.subscribe((current, previous) => {
      if (current.selectedNoteId !== previous.selectedNoteId) clearNoteSelection();
    });
    window.addEventListener("app:clear-note-selection", clearNoteSelection);
    return () => {
      unsubscribeWorkspace();
      unsubscribeFolder();
      unsubscribeNote();
      window.removeEventListener("app:clear-note-selection", clearNoteSelection);
    };
  }, []);

  const moveNote = useNoteStore((state) => state.moveNote);

  const effectiveSelectedNoteIds = useMemo(
    () => selectedNoteIds.filter((id) => visibleNoteIds.has(id)),
    [selectedNoteIds, visibleNoteIds]
  );

  // 筛掉的条目退出批量选择，清除筛选后不会意外重新参与操作。
  if (effectiveSelectedNoteIds.length !== selectedNoteIds.length) {
    setNoteSelection({
      noteIds: effectiveSelectedNoteIds,
      anchorId: selectionAnchorId && visibleNoteIds.has(selectionAnchorId) ? selectionAnchorId : null
    });
  }

  // 右键菜单或拖动过程中，另一个窗口也可能更新当前工作区的筛选。
  const currentVisibleIds = useRef(visibleNoteIds);
  useLayoutEffect(() => {
    currentVisibleIds.current = visibleNoteIds;
  }, [visibleNoteIds]);

  const isCurrentWorkspace = useCallback(() => {
    const current = useWorkspaceStore.getState();
    return !current.isLoading && current.workspacePath === workspacePath && current.revision === workspaceRevision;
  }, [workspacePath, workspaceRevision]);

  const getVisibleBatchNoteIds = useCallback(
    (noteIds: string[]) => {
      if (!isCurrentWorkspace() || useFolderStore.getState().selectedFolderId !== selectedFolderId) {
        return [];
      }
      return [...new Set(noteIds)].filter((id) => visibleNoteIds.has(id) && currentVisibleIds.current.has(id));
    },
    [isCurrentWorkspace, selectedFolderId, visibleNoteIds]
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 }
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    if (event.active.data.current?.folder) {
      setDraggingFolder(event.active.data.current.folder.name);
      return;
    }
    const activeId = String(event.active.id);
    if (!activeId.startsWith(NOTE_DRAG_PREFIX)) return;
    const noteId = activeId.slice(NOTE_DRAG_PREFIX.length);
    const isDraggingSelected = effectiveSelectedNoteIds.includes(noteId);
    const currentDraggingIds = isDraggingSelected ? effectiveSelectedNoteIds : [noteId];
    setDraggingNoteId(noteId);
    setDraggingNoteIds(currentDraggingIds);
    if (!isDraggingSelected) {
      setNoteSelection({ noteIds: [noteId], anchorId: noteId });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setDraggingFolder(null);
    setDraggingNoteId(null);
    setDraggingNoteIds([]);
    const currentWorkspace = useWorkspaceStore.getState();
    if (
      currentWorkspace.isLoading ||
      currentWorkspace.workspacePath !== workspacePath ||
      currentWorkspace.revision !== workspaceRevision
    )
      return;
    if (!over?.id || typeof active.id !== "string" || typeof over.id !== "string") return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const folder = active.data.current?.folder;
    if (folder && overId.startsWith(FOLDER_DROP_PREFIX)) {
      const parent = overId.slice(FOLDER_DROP_PREFIX.length) || null;
      void useFolderStore
        .getState()
        .renameFolder(folder.id, folder.name, parent)
        .catch(() => {
          // The store reports the failure and keeps the original path.
        });
      return;
    }
    if (!activeId.startsWith(NOTE_DRAG_PREFIX)) return;
    const noteId = activeId.slice(NOTE_DRAG_PREFIX.length);
    const currentDraggingIds = draggingNoteIds.length > 0 ? draggingNoteIds : [noteId];

    if (currentDraggingIds.some((id) => !currentVisibleIds.current.has(id))) return;

    if (overId === EDITOR_DROP_OPEN_ID) {
      if (mainOverlay || mode !== "files") return;
      if (currentDraggingIds.every(isAttachment) && insertDraggedAttachments(currentDraggingIds, event)) return;
      onOpenNote(noteId);
      return;
    }

    if (!overId.startsWith(FOLDER_DROP_PREFIX)) return;
    const targetFolderId = overId.slice(FOLDER_DROP_PREFIX.length);
    if (currentDraggingIds.length <= 1) {
      void moveNote(noteId, targetFolderId);
      return;
    }

    void (async () => {
      const { movedCount, skippedCount, renamedCount, cancelled } = await moveNotesInWorkspace(
        currentDraggingIds,
        targetFolderId,
        moveNote,
        { workspacePath, revision: workspaceRevision }
      );
      if (cancelled) return;
      if (movedCount > 0 && skippedCount === 0) {
        toast.success(
          renamedCount > 0
            ? t("moveNotesSuccessWithRenamed", { count: movedCount, renamedCount })
            : t("moveNotesSuccess", { count: movedCount })
        );
      } else if (movedCount > 0) {
        toast.success(
          renamedCount > 0
            ? t("moveNotesPartialWithRenamed", { movedCount, skippedCount, renamedCount })
            : t("moveNotesPartial", { movedCount, skippedCount })
        );
      } else {
        toast.error(t("errors.moveNoteFailed"));
      }
    })();
  };

  const draggingNote = draggingNoteId ? notes.find((note) => note.id === draggingNoteId) : null;
  const handleImportExternalMarkdownFiles = useCallback(
    async (sourcePaths: string[], folderId: string | null = selectedFolderId) => {
      if (!workspacePath || !isCurrentWorkspace()) {
        return { importedCount: 0, skippedCount: sourcePaths.length, importedNoteIds: [] };
      }

      let targetDir = workspacePath;
      if (folderId !== null) {
        const folder = useFolderStore.getState().folders.find((folder) => folder.id === folderId);
        if (!folder) throw new Error("The import destination is no longer available");
        targetDir = folder.path ?? joinWorkspacePath(workspacePath, folder.id);
      }

      const result = await workspaceIpc.importMarkdownFiles(sourcePaths, targetDir);
      for (const folder of result.importedFolders ?? []) {
        if (!isCurrentWorkspace()) return { ...result, importedNoteIds: [] };
        const id = getWorkspaceRelativePath(workspacePath, folder);
        if (id) useFolderStore.getState().handleFolderAdded(id, folder);
      }
      const importedNoteIds = await indexImportedFiles(result.importedPaths, workspacePath, workspaceRevision);
      if (!isCurrentWorkspace()) return { ...result, importedNoteIds: [] };
      const importedIds = new Set(result.importedPaths.map((path) => getWorkspaceRelativePath(workspacePath, path)));
      const availableIds = new Set<string>();
      const importedMetadata: FileMetadata[] = [];
      for (const note of useNoteStore.getState().notes) {
        if (!isAttachment(note.id)) availableIds.add(note.id);
        if (importedIds.has(note.id)) importedMetadata.push({ updatedAt: note.updatedAt, isPinned: note.isPinned });
      }
      return {
        ...result,
        importedMetadata,
        importedNoteIds: importedNoteIds.filter((id) => availableIds.has(id)),
        existingNoteIds: getIndexedExistingNoteIds(result.skippedFiles, availableIds)
      };
    },
    [isCurrentWorkspace, selectedFolderId, workspacePath, workspaceRevision]
  );
  const handleDeleteSelectedNotes = useCallback(
    async (noteIds: string[]) => {
      const uniqueNoteIds = getVisibleBatchNoteIds(noteIds);
      if (uniqueNoteIds.length === 0) return;
      if (uniqueNoteIds.length > 1 && !window.confirm(t("confirmDeleteNotes", { count: uniqueNoteIds.length }))) {
        return;
      }
      const deletingSet = new Set(uniqueNoteIds);

      for (const noteId of uniqueNoteIds) {
        if (!isCurrentWorkspace()) return;
        const target = useNoteStore.getState().notes.find((note) => note.id === noteId);
        if (!target) continue;
        await noteHandlers.handleDeleteNote(target, { skipConfirm: uniqueNoteIds.length > 1 });
      }

      if (!isCurrentWorkspace()) return;
      setNoteSelection(({ noteIds, anchorId }) => ({
        noteIds: noteIds.filter((id) => !deletingSet.has(id)),
        anchorId: anchorId && deletingSet.has(anchorId) ? null : anchorId
      }));
    },
    [getVisibleBatchNoteIds, isCurrentWorkspace, noteHandlers, t]
  );
  const handlePinSelectedNotes = useCallback(
    async (noteIds: string[]) => {
      const uniqueNoteIds = getVisibleBatchNoteIds(noteIds);
      for (const noteId of uniqueNoteIds) {
        if (!isCurrentWorkspace()) return;
        const target = useNoteStore.getState().notes.find((note) => note.id === noteId);
        if (!target || target.isPinned || isAttachment(noteId)) continue;
        await noteHandlers.handleTogglePinNote(target);
      }
    },
    [getVisibleBatchNoteIds, isCurrentWorkspace, noteHandlers]
  );
  const handleDuplicateSelectedNotes = useCallback(
    async (noteIds: string[]) => {
      const uniqueNoteIds = getVisibleBatchNoteIds(noteIds);
      for (const noteId of uniqueNoteIds) {
        if (!isCurrentWorkspace()) return;
        const target = useNoteStore.getState().notes.find((note) => note.id === noteId);
        if (!target) continue;
        await noteHandlers.handleDuplicateNote(target);
      }
    },
    [getVisibleBatchNoteIds, isCurrentWorkspace, noteHandlers]
  );
  const cursorOverlayModifier: Modifier = ({ transform, activeNodeRect, activatorEvent }) => {
    if (!activeNodeRect || !activatorEvent) return transform;

    const event = activatorEvent as MouseEvent | PointerEvent | TouchEvent;
    let pointerX: number | null = null;
    let pointerY: number | null = null;

    if ("clientX" in event && "clientY" in event) {
      pointerX = event.clientX;
      pointerY = event.clientY;
    } else if ("touches" in event && event.touches.length > 0) {
      pointerX = event.touches[0].clientX;
      pointerY = event.touches[0].clientY;
    }

    if (pointerX === null || pointerY === null) {
      return transform;
    }

    const offsetX = pointerX - activeNodeRect.left + 12;
    const offsetY = pointerY - activeNodeRect.top + 10;

    return {
      ...transform,
      x: transform.x + offsetX,
      y: transform.y + offsetY
    };
  };

  if (isLoading) {
    return (
      <div className="bg-background flex h-full items-center justify-center">
        <div role="status" aria-busy="true" className="text-muted-foreground text-sm">
          {t("common:workspace.loading")}
        </div>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        const pointerCollisions = pointerWithin(args);
        if (pointerCollisions.length > 0 || args.active.data.current?.folder) return pointerCollisions;
        // Fallback only for folder drop targets. Editor open should require pointer-within.
        return rectIntersection(args).filter(({ id }) => String(id).startsWith(FOLDER_DROP_PREFIX));
      }}
      measuring={{
        droppable: {
          strategy: MeasuringStrategy.Always
        }
      }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setDraggingFolder(null);
        setDraggingNoteId(null);
        setDraggingNoteIds([]);
      }}
    >
      <GitActivity root={workspacePath!} key={workspaceRevision} showGit={onOpenGit}>
        <KnowledgeWorkspace root={workspacePath!} open={onOpenNote}>
          {(knowledge, hide) => (
            <MainLayout
              mode={mode}
              navigation={navigation}
              views={views}
              inert={isOperationPending}
              mainOverlay={mainOverlay}
              leftSidebar={
                <FolderTree
                  key={workspacePath}
                  workspacePath={workspacePath ?? undefined}
                  folders={foldersWithCount}
                  selectedFolderId={selectedFolderId}
                  totalNoteCount={totalNoteCount}
                  notesOnly={onlyMarkdown(fileFilter)}
                  onSelectFolder={(id) => {
                    hide();
                    selectFolder(id);
                  }}
                  onRevealFolder={revealFolder}
                  onOpenImportedNote={onOpenImportedNote}
                  onImportExternalMarkdownFiles={handleImportExternalMarkdownFiles}
                  onCreateFolder={folderHandlers.handleCreateFolder}
                  onImportRss={folderHandlers.handleImportRss}
                  onUpdateRss={folderHandlers.handleUpdateRss}
                  onUnsubscribeRss={folderHandlers.handleUnsubscribeRss}
                  onShowFolderInExplorer={folderHandlers.handleShowFolderInExplorer}
                  onCopyFolderRelativePath={folderHandlers.handleCopyFolderRelativePath}
                  onCopyFolderAbsolutePath={folderHandlers.handleCopyFolderAbsolutePath}
                  onDeleteFolder={folderHandlers.handleDeleteFolder}
                  onRenameFolder={folderHandlers.handleRenameFolder}
                />
              }
              rightSidebar={
                <>
                  {knowledge && <Library />}
                  <div className={knowledge ? "hidden" : "h-full"} inert={knowledge}>
                    <NoteList
                      key={selectedFolderId ?? ""}
                      importDestination={importDestination}
                      notes={formattedNotes}
                      fileSort={fileSort}
                      onFileSortChange={setFileSort}
                      filter={{ value: fileFilter, onChange: setFileFilter, getTypeCounts, hasHiddenFiles }}
                      selectedNoteId={selectedNoteId ?? undefined}
                      selectedNoteIds={effectiveSelectedNoteIds}
                      selectionAnchorId={selectionAnchorId}
                      onSelectNote={onOpenNote}
                      onOpenImportedNote={onOpenImportedNote}
                      onCreateNote={noteHandlers.handleCreateNote}
                      onCreateFromUrl={dialogState.openUrlCreateDialog}
                      onShowNoteInExplorer={noteHandlers.handleShowNoteInExplorer}
                      onCopyNoteRelativePath={noteHandlers.handleCopyNoteRelativePath}
                      onCopyNoteAbsolutePath={noteHandlers.handleCopyNoteAbsolutePath}
                      onCopyNotesRelativePaths={(noteIds) => {
                        const visibleIds = getVisibleBatchNoteIds(noteIds);
                        return visibleIds.length ? noteHandlers.handleCopyNotesRelativePaths(visibleIds) : undefined;
                      }}
                      onCopyNotesAbsolutePaths={(noteIds) => {
                        const visibleIds = getVisibleBatchNoteIds(noteIds);
                        return visibleIds.length ? noteHandlers.handleCopyNotesAbsolutePaths(visibleIds) : undefined;
                      }}
                      onDeleteNote={noteHandlers.handleDeleteNote}
                      onDeleteNotes={handleDeleteSelectedNotes}
                      onRenameNote={noteHandlers.handleRenameNote}
                      onDuplicateNote={noteHandlers.handleDuplicateNote}
                      onDuplicateNotes={handleDuplicateSelectedNotes}
                      onTogglePinNote={noteHandlers.handleTogglePinNote}
                      onPinNotes={handlePinSelectedNotes}
                      exportActions={noteHandlers.exportActions}
                      onPushToGitHub={noteHandlers.handlePushToGitHub}
                      onImportExternalMarkdownFiles={handleImportExternalMarkdownFiles}
                      onSelectionChange={setNoteSelection}
                    />
                  </div>
                </>
              }
              mainContent={
                <>
                  <div className={knowledge ? "invisible h-full" : "h-full"} inert={knowledge}>
                    <EditorArea
                      importDestination={importDestination}
                      content={editorContent}
                      onChange={updateNoteContent}
                      hasNote={!!selectedNoteId}
                      noteId={selectedNoteId ?? undefined}
                      openNoteIds={openNoteIds}
                      notes={notes}
                      onCopyNoteRelativePath={noteHandlers.handleCopyNoteRelativePath}
                      onCopyNoteAbsolutePath={noteHandlers.handleCopyNoteAbsolutePath}
                      onShowNoteInExplorer={noteHandlers.handleShowNoteInExplorer}
                      onRenameNote={noteHandlers.handleRenameNote}
                      onDuplicateNote={noteHandlers.handleDuplicateNote}
                      exportActions={noteHandlers.exportActions}
                      onPushToGitHub={noteHandlers.handlePushToGitHub}
                      onDeleteNote={noteHandlers.handleDeleteNote}
                      onImportExternalMarkdownFiles={handleImportExternalMarkdownFiles}
                      onAutoOpenImportedNote={onOpenNote}
                      onOpenImportedNote={onOpenImportedNote}
                      noteDropTargetId={EDITOR_DROP_OPEN_ID}
                      covered={knowledge || !!mainOverlay || mode !== "files"}
                    />
                  </div>
                  {knowledge && <KnowledgeDetail />}
                </>
              }
            />
          )}
        </KnowledgeWorkspace>
      </GitActivity>
      <NoteDialogs
        onOpenNote={onOpenNote}
        createFolderParent={dialogState.createFolderParent}
        showCreateFolderDialog={dialogState.showCreateFolderDialog}
        onCloseCreateFolderDialog={dialogState.closeCreateFolderDialog}
        showCreateNoteDialog={dialogState.showCreateNoteDialog}
        onCloseCreateNoteDialog={dialogState.closeCreateNoteDialog}
        showRssImportDialog={dialogState.showRssImportDialog}
        onCloseRssImportDialog={dialogState.closeRssImportDialog}
        showUrlCreateDialog={dialogState.showUrlCreateDialog}
        onCloseUrlCreateDialog={dialogState.closeUrlCreateDialog}
        showRenameNoteDialog={dialogState.showRenameNoteDialog}
        noteToRename={dialogState.noteToRename}
        onCloseRenameNoteDialog={dialogState.closeRenameNoteDialog}
        showRenameFolderDialog={dialogState.showRenameFolderDialog}
        folderToRename={dialogState.folderToRename}
        onCloseRenameFolderDialog={dialogState.closeRenameFolderDialog}
      />
      <DragOverlay adjustScale={false} dropAnimation={null} modifiers={[cursorOverlayModifier]}>
        {draggingFolder ? (
          <div className="bg-popover text-popover-foreground border-border pointer-events-none flex max-w-56 items-center gap-2 rounded-md border px-3 py-2 text-sm shadow-md">
            <Folder className="size-4 shrink-0" />
            <span className="truncate">{draggingFolder}</span>
          </div>
        ) : draggingNote ? (
          <div className="pointer-events-none cursor-grabbing">
            <ListRow
              selected
              layoutId={undefined}
              leading={<WorkspaceFileIcon id={draggingNote.id} />}
              label={
                draggingNoteIds.length > 1 ? (
                  <span className="block w-full truncate">
                    {t("drag.selectedCount", { count: draggingNoteIds.length })}
                  </span>
                ) : (
                  <span className="block w-full truncate">{draggingNote.title}</span>
                )
              }
              align="start"
              className="pointer-events-none w-auto max-w-[min(460px,calc(100vw-48px))]"
              contentClassName="min-w-0"
              labelClassName="truncate"
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
