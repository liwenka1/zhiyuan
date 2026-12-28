import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import { getDocument, PDFWorker, TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { IconButton } from "@/components/ui/button";
import { usePreviewReady } from "./preview-transition";
import { PageControls } from "./page-controls";
import "./pdf-reader.css";

type Props = { data: Uint8Array; tools?: HTMLElement | null; onError: (failed: true) => void };

export default function PdfReader({ data, tools, onError }: Props) {
  const { t } = useTranslation("note");
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const holder = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  usePreviewReady(drawn);

  useEffect(() => {
    let active = true;
    const port = new Worker(workerUrl, { type: "module" });
    port.onerror = () => {
      if (active) onError(true);
    };
    const worker = PDFWorker.create({ port });
    const assets = new URL(import.meta.env.DEV ? __PDF_DEV_PATH__ : "./pdf-assets/", document.baseURI).href;
    const task = getDocument({
      data: data.slice(),
      worker,
      useWorkerFetch: false,
      cMapUrl: assets + "cmaps/",
      standardFontDataUrl: assets + "standard_fonts/",
      wasmUrl: assets + "wasm/",
      iccUrl: assets + "iccs/",
      maxImageSize: 32000000,
      canvasMaxAreaInBytes: 64000000
    });
    const timer = setTimeout(() => onError(true), 20000);
    task.onPassword = () => {
      if (active) onError(true);
    };
    void task.promise
      .then((document) => {
        if (!active) return;
        if (!document.numPages) onError(true);
        else setPdf(document);
      })
      .catch(() => {
        if (active) onError(true);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      void task
        .destroy()
        .catch(() => {})
        .finally(() => {
          worker.destroy();
          port.terminate();
        });
    };
  }, [data, onError]);

  useEffect(() => {
    const host = holder.current;
    if (!host || !pdf) return;
    let disposed = false;
    let render: RenderTask | undefined;
    let layer: TextLayer | undefined;
    let width = 0;
    let frame = 0;
    let generation = 0;
    let resetScroll = true;
    async function draw() {
      const token = ++generation;
      render?.cancel();
      layer?.cancel();
      const sheet = await pdf!.getPage(page);
      if (disposed || token !== generation) return;
      const base = sheet.getViewport({ scale: 1 });
      const scale = Math.min(5, (Math.max(160, width - 40) / base.width) * (zoom / 100));
      const viewport = sheet.getViewport({ scale });
      const { width: w, height: h } = viewport;
      if (!(w > 0 && h > 0) || Math.max(w, h) > 20000) throw new Error("Invalid page dimensions");
      const dpr = Math.min(devicePixelRatio || 1, Math.sqrt(12000000 / (w * h)), 8192 / w, 8192 / h);
      const pageBox = document.createElement("div");
      pageBox.className = "relative mx-auto bg-white shadow-sm";
      pageBox.style.width = `${w}px`;
      pageBox.style.height = `${h}px`;
      pageBox.style.setProperty("--total-scale-factor", String(scale * sheet.userUnit));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(w * dpr);
      canvas.height = Math.ceil(h * dpr);
      canvas.className = "block h-full w-full";
      const container = document.createElement("div");
      container.className = "pdf-text";
      pageBox.append(canvas, container);
      render = sheet.render({ canvas, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
      await render.promise;
      if (disposed || token !== generation) return;
      // Keep the current page visible while a new page or zoom level is rendering.
      host!.replaceChildren(pageBox);
      if (resetScroll) host!.scrollTop = 0;
      resetScroll = false;
      canvas.dataset.pdfPage = String(page);
      setDrawn(true);
      layer = new TextLayer({ container, viewport, textContentSource: sheet.streamTextContent() });
      await layer.render().catch(() => {
        /* A scanned page may have no usable text layer. */
      });
      sheet.cleanup();
    }
    const observer = new ResizeObserver(() => {
      if (!host.clientWidth || width === host.clientWidth) return;
      width = host.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pending = draw();
        const token = generation;
        void pending.catch(() => {
          if (!disposed && token === generation) onError(true);
        });
      });
    });
    observer.observe(host);
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      render?.cancel();
      layer?.cancel();
    };
  }, [pdf, page, zoom, onError]);

  if (!pdf) return null;
  return (
    <>
      {tools &&
        createPortal(
          <>
            <PageControls page={page} count={pdf.numPages} onPage={setPage} />
            <span className="bg-border mx-1 h-4 w-px" />
            <IconButton disabled={zoom <= 50} aria-label={t("fileView.smaller")} onClick={() => setZoom(zoom - 25)}>
              <Minus />
            </IconButton>
            <button
              aria-label={t("fileView.fit")}
              className="hover:bg-muted h-6 w-11 rounded text-xs tabular-nums"
              onClick={() => setZoom(100)}
            >
              {zoom}%
            </button>
            <IconButton disabled={zoom >= 300} aria-label={t("fileView.larger")} onClick={() => setZoom(zoom + 25)}>
              <Plus />
            </IconButton>
          </>,
          tools
        )}
      <div
        ref={holder}
        data-pdf-reader
        tabIndex={0}
        className="bg-muted/60 h-full w-full overflow-auto p-5 outline-none [scrollbar-gutter:stable_both-edges]"
        onKeyDown={(event) => {
          if (event.key === "PageUp" || event.key === "PageDown") {
            event.preventDefault();
            setPage(Math.min(pdf.numPages, Math.max(1, page + (event.key === "PageDown" ? 1 : -1))));
          }
        }}
      />
    </>
  );
}
