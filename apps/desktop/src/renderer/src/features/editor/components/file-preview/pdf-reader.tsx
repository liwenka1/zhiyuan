import { useCallback, useLayoutEffect, useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { offset, usePosition } from "./reading-position";
import { MAX_HITS, PreviewFind } from "./preview-find";
import { literal, revealRange, textRanges } from "./text-find";
import { ZoomControls } from "./zoom-controls";
import { TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import { openPdf } from "./open-pdf";

import { usePreviewReady } from "./preview-transition";
import { PageControls } from "./page-controls";
import "./pdf-reader.css";

type Hit = { page: number; index: number; query: string };
type Props = { data: Uint8Array; tools?: HTMLElement | null; onError: (failed: true | "password") => void };

export default function PdfReader({ data, tools, onError }: Props) {
  const place = usePosition();
  const [initial] = useState(() => place?.get("pdf"));
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(initial?.page ?? 1);
  const [zoom, setZoom] = useState<number | null>(initial?.scale ?? null);
  const [natural, setNatural] = useState(1);
  const [layer, setLayer] = useState<HTMLDivElement>();
  const [match, select] = useState<Hit>();
  const rendered = useRef<{ page: number; scale: number | null; width: number } | null>(null);
  const scan = useCallback(
    async (query: string, signal: AbortSignal) => {
      const hits: Hit[] = [];
      let textFound = false,
        partial = false;
      const pattern = literal(query);
      if (!pdf) return { hits };
      for (let number = 1; number <= pdf.numPages; number++) {
        if (signal.aborted) break;
        try {
          const sheet = await pdf.getPage(number);
          if (signal.aborted) break;
          const content = await sheet.getTextContent();
          const text = content.items.map((item) => ("str" in item ? item.str : "")).join("");
          if (text.trim()) textFound = true;
          else partial = true;
          let index = 0;
          pattern.lastIndex = 0;
          while (pattern.exec(text)) {
            if (hits.length === MAX_HITS) return { hits, partial: true };
            hits.push({ page: number, index: index++, query });
          }
          if (rendered.current?.page !== number) sheet.cleanup();
        } catch {
          partial = true;
        }
      }
      return { hits, partial, noText: !textFound };
    },
    [pdf]
  );
  useLayoutEffect(() => {
    const host = holder.current;
    if (!host || !match || !layer || !host.contains(layer) || rendered.current?.page !== match.page) return;
    const range = textRanges(layer, match.query).hits[match.index];
    return range && revealRange(layer, range, host);
  }, [match, layer]);
  const holder = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  usePreviewReady(drawn);

  useEffect(() => {
    let active = true;
    const { task, close } = openPdf(data, (password) => {
      if (active) onError(password ? "password" : true);
    });
    const timer = setTimeout(() => onError(true), 20000);
    void task.promise
      .then((document) => {
        if (!active) return;
        if (!document.numPages) onError(true);
        else {
          setPage((p) => Math.min(document.numPages, p));
          setPdf(document);
        }
      })
      .catch(() => {
        if (active) onError(true);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      close();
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

    async function draw() {
      const token = ++generation;
      render?.cancel();
      layer?.cancel();
      const sheet = await pdf!.getPage(page);
      if (disposed || token !== generation) return;
      const base = sheet.getViewport({ scale: 1 });
      const scale = zoom ?? Math.min(5, Math.max(160, width - 40) / base.width);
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
      const old = rendered.current;
      const previous = place?.get("pdf");
      const same = previous?.page === page;
      const ratio = same ? w / (old?.page === page ? old.width : previous.width) : 1;
      host!.scrollTop = same ? previous.top * ratio : 0;
      host!.scrollLeft = same ? previous.left * ratio : 0;
      rendered.current = { page, scale: zoom, width: w };
      place?.set("pdf", { page, scale: zoom, width: w, ...offset(host!) });
      canvas.dataset.pdfPage = String(page);
      setNatural(scale);
      setDrawn(true);
      layer = new TextLayer({ container, viewport, textContentSource: sheet.streamTextContent() });
      await layer.render().catch(() => {
        /* A scanned page may have no usable text layer. */
      });
      if (!disposed && token === generation) setLayer(container);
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
  }, [pdf, page, zoom, onError, place]);

  if (!pdf) return null;
  const turn = (p: number) => {
    select(undefined);
    setPage(p);
  };
  const actual = zoom ?? natural;
  return (
    <div className="flex size-full min-w-0 flex-col">
      {tools &&
        createPortal(
          <>
            <PageControls page={page} count={pdf.numPages} onPage={turn} />
            <ZoomControls
              fitWidth
              value={zoom}
              min={actual <= 0.1}
              max={actual >= 5}
              change={setZoom}
              step={(direction) => setZoom(Math.max(0.1, Math.min(5, actual * 1.25 ** direction)))}
            />
          </>,
          tools
        )}
      <PreviewFind
        tools={tools}
        scan={scan}
        select={(next) => {
          select(next && { ...next });
          if (next) setPage(next.page);
        }}
        focus={holder}
      />
      <div
        onScroll={(event) => {
          const current = rendered.current;
          if (current && event.currentTarget.clientHeight)
            place?.set("pdf", { ...current, ...offset(event.currentTarget) });
        }}
        ref={holder}
        data-pdf-reader
        tabIndex={0}
        className="bg-muted/60 min-h-0 w-full flex-1 overflow-auto p-5 outline-none [scrollbar-gutter:stable_both-edges]"
        onKeyDown={(event) => {
          if (event.key === "PageUp" || event.key === "PageDown") {
            event.preventDefault();
            turn(Math.min(pdf.numPages, Math.max(1, page + (event.key === "PageDown" ? 1 : -1))));
          }
        }}
      />
    </div>
  );
}
