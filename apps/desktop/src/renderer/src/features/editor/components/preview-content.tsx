import { TextFind } from "./file-preview/text-reader-find";
import { useReadingScroll } from "./file-preview/reading-position";
import { useRef, useCallback, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ExportPreview } from "./export-preview";
import { MarkdownPreview } from "./markdown-preview";
import { PreviewReady, usePreviewReady } from "./file-preview/preview-transition";
import { renderNoteExportPreviewHtml } from "@/features/export/lib";
import { useExportLayoutStore, useExportThemeStore, useViewStore } from "@/stores";

interface PreviewContentProps {
  content: string;
  notePath?: string;
  noteId?: string;
  noteTitle?: string;
  isActive?: boolean;
  tools?: HTMLElement | null;
}

/**
 * 预览内容容器组件
 * 根据当前模式分发到不同的预览实现：
 * - 导出预览模式：使用 ExportPreview（iframe 渲染完整导出样式）
 * - 普通预览模式：使用 MarkdownPreview（直接渲染 Markdown）
 */
export function PreviewContent({ content, notePath, noteId, noteTitle, tools, isActive = true }: PreviewContentProps) {
  const { t } = useTranslation("editor");
  const exportPreview = useViewStore((state) => state.previewConfig.exportPreview) && isActive;
  const exportThemeId = useExportThemeStore((state) => state.exportThemeId);
  const exportLayout = useExportLayoutStore((state) => state.exportLayout);
  const [mediaRevision, setMediaRevision] = useState(0);
  const refreshExport = useCallback(() => setMediaRevision((value) => value + 1), []);
  const [frame, setFrame] = useState<Document>();
  const [exportPreviewDoc, setExportPreviewDoc] = useState<string>();
  const [isPreparingExportPreview, setIsPreparingExportPreview] = useState(false);
  const ready = useContext(PreviewReady);
  const viewport = useRef<HTMLDivElement>(null);
  const visible = useViewStore((state) => state.editorMode !== "edit") && isActive;
  useReadingScroll(viewport, exportPreview ? "exported" : "markdown", visible);
  const failed = exportPreview && exportPreviewDoc === "";
  usePreviewReady(failed);

  useEffect(() => {
    if (!exportPreview) return;

    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      setIsPreparingExportPreview(true);

      try {
        const html = await renderNoteExportPreviewHtml(
          {
            title: noteTitle || t("toolbar.exportPreview"),
            markdown: content,
            themeId: exportThemeId,
            layout: exportLayout,
            notePath
          },
          signal
        );

        if (!signal.aborted) setExportPreviewDoc(html);
      } catch {
        if (!signal.aborted) setExportPreviewDoc("");
      } finally {
        if (!signal.aborted) setIsPreparingExportPreview(false);
      }
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [content, exportLayout, exportThemeId, notePath, noteTitle, exportPreview, mediaRevision, t]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {visible && (
        <TextFind
          tools={tools}
          frame={exportPreview ? frame : undefined}
          content={exportPreview ? exportPreviewDoc : content}
          viewport={viewport}
          exported={exportPreview}
        />
      )}
      <ScrollArea
        viewportRef={viewport}
        className="min-h-0 flex-1"
        id={noteId ? `preview-scroll-area-${noteId}` : "preview-scroll-area"}
        viewportRender={(props) => (
          <div
            {...props}
            data-note-preview
            tabIndex={props.tabIndex ?? -1}
            role="region"
            aria-label={noteTitle || t("toolbar.preview")}
          />
        )}
      >
        <div style={{ display: exportPreview ? "none" : "block" }}>
          <PreviewReady value={exportPreview ? undefined : ready}>
            <MarkdownPreview
              onMediaRefresh={exportPreview ? refreshExport : undefined}
              content={content}
              notePath={notePath}
              noteId={noteId}
            />
          </PreviewReady>
        </div>

        {failed ? (
          <p role="status" className="text-muted-foreground p-6 text-center text-sm">
            {t("note:previewFailed")}
          </p>
        ) : exportPreview || exportPreviewDoc ? (
          <div
            aria-hidden={!exportPreview}
            style={
              exportPreview
                ? undefined
                : {
                    height: 0,
                    overflow: "hidden",
                    opacity: 0,
                    pointerEvents: "none"
                  }
            }
          >
            <ExportPreview
              onDocument={setFrame}
              previewDoc={exportPreviewDoc ?? ""}
              isRendering={isPreparingExportPreview}
              isActive={exportPreview}
            />
          </div>
        ) : null}
      </ScrollArea>
    </div>
  );
}
