import { isAttachment, workspaceFileKind } from "@shared/workspace-files";
import { SourceEditor } from "./source-editor";
import { FileToolbar } from "./file-toolbar";
import { FileBreadcrumbs } from "./file-breadcrumbs";
import { AttachmentPreview } from "./attachment-preview";
import { PreviewReady, previewKey, usePreviewTransition } from "./file-preview/preview-transition";
import { PreviewCache, PreviewCacheContext } from "./file-preview/preview-cache";
import { FileLoading } from "./file-preview/file-unavailable";
import { useEffect, useLayoutEffect, useMemo, useCallback, memo, useRef, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { EditorToolbar } from "./editor-toolbar";
import { EditorContent } from "./editor-content";
import { PreviewContent } from "./preview-content";
import { EmptyEditor } from "./empty-state";
import { DropHoverMask } from "@/components/app";
import { ReadingHistory, ReadingScope } from "./file-preview/reading-position";
import { useViewStore, useNoteStore, useWorkspaceStore } from "@/stores";
import {
  useExternalMarkdownDrop,
  type MarkdownDropDestination,
  type MarkdownDropResult,
  type OpenImportedNote
} from "@/hooks";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle, useGroupRef } from "@/components/ui/resizable";
import type { Note } from "@/types";
import { FileLocationItems, FileMenuItems, type FileMenuActions } from "@/components/app/file-menu-items";
import { useGitMarks } from "@/features/git/git-marks";
import { FileConflict } from "@/features/git/conflict-editor";

// 与 workspace.tsx 中的 NOTE_DRAG_PREFIX 保持一致，
// 用于区分内部笔记拖拽与其他可能的 draggable。
const NOTE_DRAG_PREFIX = "note-";

interface EditorAreaProps extends FileMenuActions {
  content?: string;
  onChange?: (content: string) => void;
  hasNote?: boolean;
  noteId?: string;
  openNoteIds?: string[];
  notes?: Note[];
  importDestination?: MarkdownDropDestination;
  onImportExternalMarkdownFiles?: (sourcePaths: string[]) => Promise<MarkdownDropResult>;
  onAutoOpenImportedNote?: (noteId: string) => boolean | void;
  onOpenImportedNote?: OpenImportedNote;
  noteDropTargetId?: string;
  covered?: boolean;
}

export function EditorArea({
  content = "",
  onChange,
  hasNote = false,
  noteId,
  openNoteIds = [],
  notes = [],
  importDestination,
  onImportExternalMarkdownFiles,
  onAutoOpenImportedNote,
  onOpenImportedNote,
  noteDropTargetId,
  covered = false,
  ...fileActions
}: EditorAreaProps) {
  const editorMode = useViewStore((state) => state.editorMode);
  const isPresentationMode = useViewStore((state) => state.isPresentationMode);
  const splitLayout = useViewStore((state) => state.splitLayout);
  const setSplitLayout = useViewStore((state) => state.setSplitLayout);
  const playingNoteIds = useNoteStore((state) => state.playingNoteIds);
  const [fileTools, setFileTools] = useState<HTMLDivElement | null>(null);
  const revision = useWorkspaceStore((state) => state.revision);
  const { previewCache, history } = useMemo(
    () => ({ previewCache: new PreviewCache(), history: new ReadingHistory(), revision }),
    [revision]
  );
  const [symbolSlot, setSymbolSlot] = useState<HTMLSpanElement | null>(null);
  const {
    setNodeRef: setEditorDropNodeRef,
    isOver: isEditorDropOver,
    active: editorDropActive
  } = useDroppable({
    id: noteDropTargetId ?? "editor-drop-open",
    disabled: covered
  });
  const { isFileDropHover, destinationHint, dragHandlers, cancelPendingAutoOpen } = useExternalMarkdownDrop({
    destination: importDestination,
    onImportExternalMarkdownFiles,
    onOpenImportedNote,
    tryAutoOpenImportedNote: (importedId) => {
      // noteId belongs to the editor that received this drop.
      if (
        !onAutoOpenImportedNote ||
        useNoteStore.getState().selectedNoteId !== (noteId ?? null) ||
        useViewStore.getState().isPresentationMode
      ) {
        return false;
      }
      return onAutoOpenImportedNote(importedId) !== false;
    }
  });
  // Leaving the original editor also invalidates its drop if the user comes back before the copy finishes.
  useLayoutEffect(() => cancelPendingAutoOpen, [noteId, isPresentationMode, cancelPendingAutoOpen]);

  // 内部 note 被拖到编辑区上方时，也要显示遮罩；
  // 直接消费 dnd-kit 的 isOver + active.id，避免把"hover 状态"在组件外维护。
  const isNoteDragHover =
    isEditorDropOver && !!editorDropActive && String(editorDropActive.id).startsWith(NOTE_DRAG_PREFIX);
  const isDropMaskVisible = isFileDropHover || isNoteDragHover;

  const openNotes = useMemo(
    () => openNoteIds.map((id) => notes.find((note) => note.id === id)).filter(Boolean) as Note[],
    [notes, openNoteIds]
  );

  const activeFile = openNotes.find((note) => note.id === noteId);
  const git = useGitMarks();
  const mark = noteId && git.files.get(noteId);
  const conflict = mark === "!" || mark === "✓";
  const { visible, preparing, pending, onReady } = usePreviewTransition(
    conflict ? undefined : activeFile,
    notes,
    editorMode === "preview",
    !!activeFile && history.lookup(activeFile.filePath ?? activeFile.id)?.get("preview") === true
  );
  const displayed = conflict ? activeFile : visible;
  const attachment = visible && isAttachment(visible.id) ? visible : undefined;
  // Keep at most two foreground layers. Background playback belongs to its original Markdown panel.
  const backgroundNotes = openNotes.filter(
    (note) =>
      note.id !== visible?.id && note.id !== noteId && playingNoteIds.includes(note.id) && !isAttachment(note.id)
  );
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!preparing && viewport.current === document.activeElement) {
      const target = viewport.current?.querySelector<HTMLElement>("[data-active-note]");
      const focus = target?.querySelector<HTMLElement>("[data-note-preview]") ?? target;
      focus?.focus({ preventScroll: true });
    }
  }, [preparing]);

  const editorMainContent =
    !hasNote && !content && backgroundNotes.length === 0 ? (
      <EmptyEditor />
    ) : (
      <>
        {conflict && <FileConflict file={noteId!} key={noteId} content={content} />}
        {[visible, preparing, ...backgroundNotes].map((file) => {
          if (!file) return null;
          const incoming = file === preparing;
          const background = file !== visible && !incoming;
          const tools = incoming ? null : fileTools;
          return (
            <div
              key={revision + "-" + previewKey(file)}
              data-current-file={!preparing && !background ? file.id : undefined}
              className={background ? "hidden" : incoming ? "pointer-events-none absolute inset-0 opacity-0" : "h-full"}
            >
              <ReadingScope history={history} path={file.filePath ?? file.id}>
                <PreviewReady value={file === activeFile ? onReady : undefined}>
                  {!isAttachment(file.id) ? (
                    <OpenNotePanels
                      noteId={file.id}
                      noteTitle={file.title}
                      content={file.content}
                      notePath={file.filePath}
                      previewTools={background ? null : tools}
                      isActive={!background}
                      editorMode={editorMode}
                      splitLayout={splitLayout}
                      setSplitLayout={(sizes) => setSplitLayout([sizes[0] ?? 50, sizes[1] ?? 50])}
                      onChange={onChange}
                    />
                  ) : workspaceFileKind(file.id) === "text" && !file.deferred ? (
                    <SourceEditor
                      file={file}
                      content={file === activeFile ? content : file.content}
                      tools={tools}
                      symbolSlot={incoming ? null : symbolSlot}
                      onChange={onChange}
                    />
                  ) : (
                    <AttachmentPreview file={file} fileTools={tools} />
                  )}
                </PreviewReady>
              </ReadingScope>
            </div>
          );
        })}
      </>
    );

  return (
    <div
      ref={setEditorDropNodeRef}
      className="relative flex h-full flex-col"
      onClickCapture={preparing ? (event) => event.stopPropagation() : undefined}
      {...dragHandlers}
    >
      {/* 外部文件 / 内部笔记拖到编辑区时的提示遮罩：
          作为编辑区根节点的子元素，自动跟随面板位置和尺寸。 */}
      <DropHoverMask visible={isDropMaskVisible} hint={destinationHint} bottomGapPx={0} />

      {/* Narrow panes collapse breadcrumb segments and secondary preview controls first. */}
      <div className="@container/filebar flex min-w-0 shrink-0 items-center justify-end" inert={!!preparing}>
        {displayed && (
          <FileBreadcrumbs
            id={displayed.id}
            menu={
              <FileLocationItems
                file={displayed}
                {...fileActions}
                onRenameNote={conflict ? undefined : fileActions.onRenameNote}
              />
            }
            symbolRef={setSymbolSlot}
          />
        )}
        {conflict ? null : attachment ? (
          <FileToolbar key={attachment.id} menu={<FileMenuItems file={attachment} {...fileActions} />}>
            <div ref={setFileTools} className="flex shrink-0 items-center gap-1 empty:hidden" />
          </FileToolbar>
        ) : (
          <EditorToolbar
            previewTools={setFileTools}
            content={preparing ? (visible?.content ?? "") : content}
            covered={covered || !!preparing}
            {...fileActions}
          />
        )}
      </div>
      <div
        ref={viewport}
        data-preview-switch={preparing?.id}
        aria-busy={pending}
        tabIndex={-1}
        className="relative min-h-0 flex-1 overflow-hidden outline-none"
      >
        <div className="h-full" inert={!!preparing}>
          <PreviewCacheContext value={previewCache}>{editorMainContent}</PreviewCacheContext>
        </div>
        {pending && <FileLoading />}
      </div>
    </div>
  );
}

/**
 * 始终挂载 ResizablePanelGroup，通过 groupRef.setLayout() 一次性切换整个布局，
 * 避免 EditorContent / PreviewContent 在模式切换时反复卸载和重新挂载。
 *
 * - edit 模式：editor = 100%, preview = 0%
 * - preview 模式：editor = 0%, preview = 100%
 * - split 模式：按 splitLayout 分配比例
 */
const OpenNotePanels = memo(
  function OpenNotePanels({
    noteId,
    noteTitle,
    previewTools,
    content,
    notePath,
    isActive,
    editorMode,
    splitLayout,
    setSplitLayout,
    onChange
  }: {
    noteId: string;
    noteTitle: string;
    previewTools: HTMLElement | null;
    content: string;
    notePath?: string;
    isActive: boolean;
    editorMode: "edit" | "preview" | "split";
    splitLayout: number[];
    setSplitLayout: (sizes: number[]) => void;
    onChange?: (content: string) => void;
  }) {
    const groupRef = useGroupRef();
    const isProgrammaticRef = useRef(false);
    const isDraggingRef = useRef(false);
    const splitLayoutRef = useRef(splitLayout);
    const editorModeRef = useRef(editorMode);
    const editorPanelId = `${noteId}-editor`;
    const previewPanelId = `${noteId}-preview`;

    // 保持 ref 同步
    useEffect(() => {
      splitLayoutRef.current = splitLayout;
    }, [splitLayout]);
    useEffect(() => {
      editorModeRef.current = editorMode;
    }, [editorMode]);

    const handleContentChange = useCallback(
      (value: string) => {
        onChange?.(value);
      },
      [onChange]
    );

    // 仅在 split 模式下的用户拖动才保存布局
    const handleLayoutChanged = useCallback(
      (layout: { [panelId: string]: number }) => {
        if (editorModeRef.current !== "split" || isProgrammaticRef.current) {
          return;
        }
        const editorSize = layout[editorPanelId];
        const previewSize = layout[previewPanelId];
        if (typeof editorSize === "number" && typeof previewSize === "number") {
          setSplitLayout([editorSize, previewSize]);
        }
      },
      [editorPanelId, previewPanelId, setSplitLayout]
    );

    // 双击 handle 重置为 50/50
    const resetSplitToDefault = useCallback(() => {
      if (editorModeRef.current !== "split" || !groupRef.current) return;
      isProgrammaticRef.current = true;
      groupRef.current.setLayout({ [editorPanelId]: 50, [previewPanelId]: 50 });
      setSplitLayout([50, 50]);
      isProgrammaticRef.current = false;
    }, [groupRef, editorPanelId, previewPanelId, setSplitLayout]);

    // 计算目标布局的工具函数
    const getTargetLayout = useCallback(
      (mode: string) => {
        if (mode === "edit") {
          return { [editorPanelId]: 100, [previewPanelId]: 0 };
        } else if (mode === "preview") {
          return { [editorPanelId]: 0, [previewPanelId]: 100 };
        } else {
          const layout = splitLayoutRef.current;
          return { [editorPanelId]: layout[0], [previewPanelId]: layout[1] };
        }
      },
      [editorPanelId, previewPanelId]
    );

    // 核心 effect：只在 editorMode 变化时通过 setLayout 一次性设置整个布局
    useEffect(() => {
      if (!groupRef.current) return;

      isProgrammaticRef.current = true;
      groupRef.current.setLayout(getTargetLayout(editorMode));
      isProgrammaticRef.current = false;

      if (editorMode !== "split") {
        isDraggingRef.current = false;
      }
    }, [editorMode, groupRef, getTargetLayout]);

    // 监听 pointerup 停止拖动标记
    useEffect(() => {
      const handlePointerUp = () => {
        isDraggingRef.current = false;
      };
      document.addEventListener("pointerup", handlePointerUp);
      return () => document.removeEventListener("pointerup", handlePointerUp);
    }, []);

    const isSplit = editorMode === "split";

    return (
      <div data-active-note={isActive || undefined} className={isActive ? "h-full" : "hidden"}>
        <ResizablePanelGroup
          orientation="horizontal"
          className="h-full"
          groupRef={groupRef}
          onLayoutChanged={handleLayoutChanged}
        >
          <ResizablePanel
            id={editorPanelId}
            defaultSize={editorMode === "preview" ? "0%" : editorMode === "split" ? `${splitLayout[0]}%` : "100%"}
            minSize="0%"
            collapsible
            collapsedSize="0%"
          >
            <EditorContent content={content} onChange={handleContentChange} noteId={noteId} />
          </ResizablePanel>

          <ResizableHandle
            className={
              isSplit
                ? "bg-border hover:bg-primary w-px transition-colors"
                : "pointer-events-none w-0 border-0 bg-transparent p-0 opacity-0"
            }
            onPointerDown={() => {
              if (isSplit) isDraggingRef.current = true;
            }}
            onDoubleClick={resetSplitToDefault}
          />

          <ResizablePanel
            id={previewPanelId}
            defaultSize={editorMode === "edit" ? "0%" : editorMode === "split" ? `${splitLayout[1]}%` : "100%"}
            minSize="0%"
            collapsible
            collapsedSize="0%"
          >
            <PreviewContent
              tools={previewTools}
              content={content}
              notePath={notePath}
              noteId={noteId}
              noteTitle={noteTitle}
              isActive={isActive}
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    );
  },
  (prev, next) =>
    prev.noteId === next.noteId &&
    prev.noteTitle === next.noteTitle &&
    prev.previewTools === next.previewTools &&
    prev.content === next.content &&
    prev.notePath === next.notePath &&
    prev.isActive === next.isActive &&
    prev.editorMode === next.editorMode &&
    prev.splitLayout[0] === next.splitLayout[0] &&
    prev.splitLayout[1] === next.splitLayout[1]
);
