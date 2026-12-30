import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DelayedProgress } from "@/components/ui/delayed-progress";
import { usePreviewReady } from "./file-preview/preview-transition";

interface ExportPreviewProps {
  previewDoc: string;
  isRendering: boolean;
  isActive: boolean;
  onDocument?: (doc: Document) => void;
}

/**
 * 导出预览组件 - 使用 iframe 渲染完整的导出 HTML
 * 包含完整的导出样式、主题和布局配置
 */
export function ExportPreview({ previewDoc, isRendering, isActive, onDocument }: ExportPreviewProps) {
  const { t } = useTranslation("editor");
  const [iframeHeight, setIframeHeight] = useState(0);
  const previewSession = useMemo(() => Symbol(previewDoc ? "export-preview" : "empty-export-preview"), [previewDoc]);
  const [readySession, setReadySession] = useState<symbol | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const isReady = readySession === previewSession && iframeHeight > 0;
  const switchingFile = usePreviewReady(isActive && isReady);

  useLayoutEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [previewDoc]);

  // 同步 iframe 高度
  const handleIframeLoad = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    onDocument?.(doc);
    const syncHeight = () => {
      const shell = doc.querySelector(".export-layout-shell") as HTMLElement | null;
      const contentHeight = shell?.offsetHeight ?? 0;
      const bodyStyle = doc.defaultView?.getComputedStyle(doc.body ?? doc.documentElement);
      const bodyPaddingTop = Number.parseFloat(bodyStyle?.paddingTop ?? "0") || 0;
      const bodyPaddingBottom = Number.parseFloat(bodyStyle?.paddingBottom ?? "0") || 0;
      const measured = contentHeight > 0 ? contentHeight + bodyPaddingTop + bodyPaddingBottom : 0;
      const fallback = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
      setIframeHeight(Math.max(320, measured || fallback));
    };

    // Reveal at the measured height. Animating from zero can expose an empty
    // frame even after the document has loaded and the previous file is gone.
    syncHeight();
    setReadySession(previewSession);
    observerRef.current?.disconnect();
    const nextObserver = new ResizeObserver(syncHeight);
    nextObserver.observe(doc.documentElement);
    if (doc.body) {
      nextObserver.observe(doc.body);
    }
    observerRef.current = nextObserver;
  };

  return (
    <div style={{ padding: "0 0 var(--editor-bottom-space) 0" }}>
      <div className="relative min-h-55 overflow-hidden">
        {previewDoc ? (
          <iframe
            ref={iframeRef}
            title="export-preview"
            srcDoc={previewDoc}
            onLoad={handleIframeLoad}
            className="w-full border-0 bg-transparent"
            style={{
              height: iframeHeight,
              visibility: iframeHeight > 0 ? "visible" : "hidden"
            }}
            sandbox="allow-same-origin"
            scrolling="no"
          />
        ) : null}
        {isActive && !switchingFile && (isRendering || (previewDoc && !isReady)) && (
          <DelayedProgress edge label={t("toolbar.exportPreviewOpening")} />
        )}
      </div>
    </div>
  );
}
