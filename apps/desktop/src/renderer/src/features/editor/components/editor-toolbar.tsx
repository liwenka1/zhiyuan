import { useEffect, useState } from "react";
import { ToolbarHint } from "@/components/app/workspace-toolbar";
import { FileToolbar } from "./file-toolbar";
import {
  Eye,
  Wand2,
  TableOfContents as TocIcon,
  Pin,
  PinOff,
  Presentation,
  Columns2,
  FolderOpen,
  Pencil,
  Copy,
  ClipboardCopy,
  Trash2,
  FileOutput,
  Github
} from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Toggle } from "@/components/ui/toggle";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { TableOfContents } from "./table-of-contents";
import { useViewStore } from "@/stores";
import { useNoteStore } from "@/stores";
import { useTranslation } from "react-i18next";
import { NoteExportMenu, type NoteExportActions } from "@/features/export/components/note-export-menu";

interface EditorToolbarProps {
  content?: string;
  covered?: boolean;
  onShowNoteInExplorer?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onRenameNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onDuplicateNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  exportActions?: NoteExportActions;
  onDeleteNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onPushToGitHub?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
}

export function EditorToolbar({
  content = "",
  covered = false,
  onShowNoteInExplorer,
  onRenameNote,
  onDuplicateNote,
  exportActions,
  onDeleteNote,
  onPushToGitHub
}: EditorToolbarProps) {
  const editorMode = useViewStore((state) => state.editorMode);
  const isPresentationMode = useViewStore((state) => state.isPresentationMode);
  const setExclusiveMode = useViewStore((state) => state.setExclusiveMode);
  const exportPreview = useViewStore((state) => state.previewConfig.exportPreview);
  const formatCurrentNote = useNoteStore((state) => state.formatCurrentNote);
  const selectedNote = useNoteStore((state) => state.getSelectedNote());
  const selectedNoteId = useNoteStore((state) => state.selectedNoteId);
  const { t } = useTranslation(["editor", "note"]);
  const [tocOpen, setTocOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);

  useEffect(() => {
    const handleMode = (event: Event) => {
      const detail = (event as CustomEvent).detail as { mode?: "preview" | "split" | "exportPreview" | "presentation" };
      const mode = detail?.mode;
      if (!mode) return;
      setExclusiveMode(mode);
    };
    const handleToc = () => setTocOpen(true);
    window.addEventListener("app:set-editor-mode", handleMode as EventListener);
    window.addEventListener("app:toggle-editor-toc", handleToc);
    return () => {
      window.removeEventListener("app:set-editor-mode", handleMode as EventListener);
      window.removeEventListener("app:toggle-editor-toc", handleToc);
    };
  }, [setExclusiveMode]);

  const handleFormat = () => {
    formatCurrentNote();
  };

  const isPreviewMode = editorMode === "preview";
  const isSplitMode = editorMode === "split";
  const hasNote = !!selectedNoteId;
  const showPreview = isPreviewMode || isSplitMode; // 预览或分栏模式下都显示预览内容
  const noteSummary = selectedNote
    ? {
        id: selectedNote.id,
        title: selectedNote.title,
        updatedAt: selectedNote.updatedAt,
        isPinned: selectedNote.isPinned
      }
    : null;

  const tocAvailable = hasNote && showPreview && !exportPreview && !covered;

  const handleShowInExplorer = () => {
    if (noteSummary) {
      onShowNoteInExplorer?.(noteSummary);
    }
  };

  const handleRenameNote = () => {
    if (noteSummary) {
      onRenameNote?.(noteSummary);
    }
  };

  const handleDuplicateNote = () => {
    if (noteSummary) {
      onDuplicateNote?.(noteSummary);
    }
  };

  const handleDeleteNote = () => {
    if (noteSummary) {
      onDeleteNote?.(noteSummary);
    }
  };

  const handlePushToGitHub = () => {
    if (noteSummary) {
      onPushToGitHub?.(noteSummary);
    }
  };

  const handleToggleExportPreview = (pressed: boolean) => {
    if (pressed) {
      setTocOpen(false);
    }
    setExclusiveMode(pressed ? "exportPreview" : "edit");
  };

  const handleTogglePreviewMode = (pressed: boolean) => {
    setExclusiveMode(pressed ? "preview" : "edit");
  };

  const handleToggleSplitMode = (pressed: boolean) => {
    setExclusiveMode(pressed ? "split" : "edit");
  };

  const handleTogglePresentationMode = (pressed: boolean) => {
    setExclusiveMode(pressed ? "presentation" : "edit");
  };

  const menu = (
    <>
      <ContextMenuItem onClick={handleShowInExplorer}>
        <FolderOpen />
        {t("toolbar.showInExplorer")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={handleRenameNote}>
        <Pencil />
        {t("toolbar.rename")}
      </ContextMenuItem>
      <ContextMenuItem
        disabled={!selectedNoteId || !exportActions || exportActions.isCopyingFullText}
        onClick={() => selectedNoteId && exportActions?.run(selectedNoteId, "copyFullText")}
      >
        <ClipboardCopy />
        {t(exportActions?.isCopyingFullText ? "note:contextMenu.copyingFullText" : "note:contextMenu.copyFullText")}
      </ContextMenuItem>
      <ContextMenuItem onClick={handleDuplicateNote}>
        <Copy />
        {t("toolbar.duplicate")}
      </ContextMenuItem>
      <ContextMenuItem onClick={handlePushToGitHub}>
        <Github />
        {t("toolbar.pushToGitHub")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {selectedNoteId && <NoteExportMenu noteId={selectedNoteId} actions={exportActions} />}
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onClick={handleDeleteNote}>
        <Trash2 />
        {t("toolbar.delete")}
      </ContextMenuItem>
    </>
  );

  return (
    <FileToolbar disabled={!hasNote} menu={menu}>
      {/* 预览按钮 */}
      <ToolbarHint label={t("toolbar.preview")}>
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          pressed={editorMode === "preview" && !exportPreview && !isPresentationMode}
          onPressedChange={handleTogglePreviewMode}
          disabled={!hasNote || isPresentationMode}
        >
          <Eye className="size-4" />
        </Toggle>
      </ToolbarHint>

      {/* 分栏按钮 */}
      <ToolbarHint label={t("toolbar.split")}>
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          pressed={editorMode === "split" && !isPresentationMode}
          onPressedChange={handleToggleSplitMode}
          disabled={!hasNote || isPresentationMode}
        >
          <Columns2 className="size-4" />
        </Toggle>
      </ToolbarHint>

      <ToolbarHint label={t("toolbar.exportPreview")}>
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          pressed={exportPreview && !isPresentationMode}
          onPressedChange={handleToggleExportPreview}
          disabled={!hasNote || isPresentationMode}
        >
          <FileOutput className="size-4" />
        </Toggle>
      </ToolbarHint>

      {/* 演示按钮 */}
      <ToolbarHint label={t("toolbar.presentation")}>
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          pressed={isPresentationMode}
          onPressedChange={handleTogglePresentationMode}
          disabled={!hasNote}
        >
          <Presentation className="size-4" />
        </Toggle>
      </ToolbarHint>

      {/* 格式化按钮 */}
      <ToolbarHint label={t("toolbar.format")}>
        <IconButton onClick={handleFormat} disabled={!hasNote || editorMode === "preview"}>
          <Wand2 className="size-4" />
        </IconButton>
      </ToolbarHint>

      {/* 目录按钮 */}
      <Popover
        open={tocAvailable && tocOpen}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && isPinned) {
            // Keep the outline while reading or editing, but let other controls dismiss it.
            const target = details.event instanceof FocusEvent ? details.event.relatedTarget : details.event.target;
            if (
              details.reason === "escape-key" ||
              ((details.reason === "outside-press" || details.reason === "focus-out") &&
                target instanceof Element &&
                target.closest("[data-active-note]"))
            ) {
              details.cancel();
              return;
            }
          }
          setTocOpen(nextOpen);
        }}
      >
        <ToolbarHint label={t("toolbar.toc")}>
          <PopoverTrigger asChild>
            <IconButton disabled={!tocAvailable}>
              <TocIcon className="size-4" />
            </IconButton>
          </PopoverTrigger>
        </ToolbarHint>
        <PopoverContent align="end" className="w-80">
          <div className="space-y-2">
            {/* 头部：标题 + 固定按钮 */}
            <div className="flex items-center justify-between">
              <h4 className="leading-none font-medium">{t("toolbar.toc")}</h4>
              <IconButton
                onClick={() => setIsPinned(!isPinned)}
                aria-pressed={isPinned}
                aria-label={isPinned ? t("toc.unpin") : t("toc.pin")}
              >
                {isPinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
              </IconButton>
            </div>
            <TableOfContents content={content} noteId={selectedNoteId ?? undefined} />
          </div>
        </PopoverContent>
      </Popover>
    </FileToolbar>
  );
}
