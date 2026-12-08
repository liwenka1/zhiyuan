import { useEffect, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  Eye,
  Wand2,
  TableOfContents as TocIcon,
  Pin,
  PinOff,
  Presentation,
  Columns2,
  EllipsisVertical,
  FolderOpen,
  Pencil,
  Copy,
  ClipboardCopy,
  Trash2,
  FileOutput,
  Github,
  Terminal
} from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Toggle } from "@/components/ui/toggle";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { TableOfContents } from "./table-of-contents";
import { useViewStore } from "@/stores";
import { useNoteStore } from "@/stores";
import { useTranslation } from "react-i18next";
import { NoteExportMenu, type NoteExportActions } from "@/features/export/components/note-export-menu";

interface EditorToolbarProps {
  content?: string;
  onShowNoteInExplorer?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onRenameNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onDuplicateNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  exportActions?: NoteExportActions;
  onDeleteNote?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
  onPushToGitHub?: (note: { id: string; title: string; updatedAt?: string; isPinned?: boolean }) => void;
}

export function EditorToolbar({
  content = "",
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
  const isTerminalOpen = useViewStore((state) => state.isTerminalOpen);
  const setTerminalOpen = useViewStore((state) => state.setTerminalOpen);
  const formatCurrentNote = useNoteStore((state) => state.formatCurrentNote);
  const selectedNote = useNoteStore((state) => state.getSelectedNote());
  const selectedNoteId = useNoteStore((state) => state.selectedNoteId);
  const { t } = useTranslation(["editor", "note"]);
  const [tocOpen, setTocOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    const handleMode = (event: Event) => {
      const detail = (event as CustomEvent).detail as { mode?: "preview" | "split" | "exportPreview" | "presentation" };
      const mode = detail?.mode;
      if (!mode) return;
      setExclusiveMode(mode);
    };
    const handleToc = () => setTocOpen(true);
    const handleMore = () => setMoreOpen(true);
    window.addEventListener("app:set-editor-mode", handleMode as EventListener);
    window.addEventListener("app:toggle-editor-toc", handleToc);
    window.addEventListener("app:toggle-more-menu", handleMore);
    return () => {
      window.removeEventListener("app:set-editor-mode", handleMode as EventListener);
      window.removeEventListener("app:toggle-editor-toc", handleToc);
      window.removeEventListener("app:toggle-more-menu", handleMore);
    };
  }, [setExclusiveMode]);

  const handleFormat = () => {
    formatCurrentNote();
  };

  const isPreviewMode = editorMode === "preview";
  const isSplitMode = editorMode === "split";
  const isEditMode = editorMode === "edit";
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

  // 编辑模式下强制关闭目录（派生状态）
  const effectiveTocOpen = isEditMode ? false : tocOpen;
  const effectiveIsPinned = isEditMode ? false : isPinned;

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

  const handleToggleTerminal = (pressed: boolean) => {
    setTerminalOpen(pressed);
  };

  return (
    <div className="flex h-12 shrink-0 items-center justify-end px-3">
      {/* 工具按钮 */}
      <div className="flex shrink-0 items-center gap-1">
        {/* 预览按钮 */}
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          aria-label={t("toolbar.preview")}
          pressed={editorMode === "preview" && !exportPreview && !isPresentationMode}
          onPressedChange={handleTogglePreviewMode}
          disabled={!hasNote || isPresentationMode}
        >
          <Eye className="size-4" />
        </Toggle>

        {/* 分栏按钮 */}
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          aria-label={t("toolbar.split")}
          pressed={editorMode === "split" && !isPresentationMode}
          onPressedChange={handleToggleSplitMode}
          disabled={!hasNote || isPresentationMode}
        >
          <Columns2 className="size-4" />
        </Toggle>

        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          aria-label={t("toolbar.exportPreview")}
          pressed={exportPreview && !isPresentationMode}
          onPressedChange={handleToggleExportPreview}
          disabled={!hasNote || isPresentationMode}
        >
          <FileOutput className="size-4" />
        </Toggle>

        {/* 演示按钮 */}
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          aria-label={t("toolbar.presentation")}
          pressed={isPresentationMode}
          onPressedChange={handleTogglePresentationMode}
          disabled={!hasNote}
        >
          <Presentation className="size-4" />
        </Toggle>

        {/* 格式化按钮 */}
        <IconButton
          aria-label={t("toolbar.format")}
          onClick={handleFormat}
          disabled={!hasNote || editorMode === "preview"}
        >
          <Wand2 className="size-4" />
        </IconButton>

        {/* 目录按钮 */}
        <Popover
          open={effectiveTocOpen}
          onOpenChange={(nextOpen) => {
            setTocOpen(nextOpen);
          }}
        >
          <PopoverTrigger asChild>
            <IconButton aria-label={t("toolbar.toc")} disabled={!hasNote || !showPreview || exportPreview}>
              <TocIcon className="size-4" />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-80"
            onInteractOutside={(e) => {
              // 如果已固定，阻止点击外部关闭
              if (effectiveIsPinned) {
                e.preventDefault();
              }
            }}
            onEscapeKeyDown={(e) => {
              // 如果已固定，阻止 ESC 键关闭
              if (effectiveIsPinned) {
                e.preventDefault();
              }
            }}
          >
            <div className="space-y-2">
              {/* 头部：标题 + 固定按钮 */}
              <div className="flex items-center justify-between">
                <h4 className="leading-none font-medium">{t("toolbar.toc")}</h4>
                <IconButton
                  onClick={() => {
                    setIsPinned(!effectiveIsPinned);
                  }}
                  aria-label={effectiveIsPinned ? t("toc.unpin") : t("toc.pin")}
                >
                  {effectiveIsPinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                </IconButton>
              </div>
              <TableOfContents content={content} noteId={selectedNoteId ?? undefined} />
            </div>
          </PopoverContent>
        </Popover>

        {/* 终端按钮 */}
        <Toggle
          size="icon-sm"
          className="data-[state=on]:bg-muted data-[state=on]:text-foreground"
          aria-label={t("toolbar.terminal")}
          pressed={isTerminalOpen}
          onPressedChange={handleToggleTerminal}
          disabled={isPresentationMode}
        >
          <Terminal className="size-4" />
        </Toggle>

        {/* 更多操作 */}
        <Menu.Root open={moreOpen} onOpenChange={setMoreOpen} modal={false}>
          <Menu.Trigger render={<IconButton aria-label={t("toolbar.more")} />} disabled={!hasNote}>
            <EllipsisVertical className="size-4" />
          </Menu.Trigger>
          <ContextMenuContent side="bottom" align="end" sideOffset={4} alignOffset={0} className="w-56">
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
              {t(
                exportActions?.isCopyingFullText ? "note:contextMenu.copyingFullText" : "note:contextMenu.copyFullText"
              )}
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
          </ContextMenuContent>
        </Menu.Root>
      </div>
    </div>
  );
}
