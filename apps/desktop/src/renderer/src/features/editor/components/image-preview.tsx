import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize, Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ToolbarHint } from "@/components/app/workspace-toolbar";
import { Button, IconButton } from "@/components/ui/button";

const MAX_SCALE = 8;
const ZOOM_STEP = 1.25;

type Size = { width: number; height: number };
type Point = { x: number; y: number };
type View = Point & { image: Size; frame: Size; scale: number | null };

const center = { x: 0, y: 0 };
const empty = { width: 0, height: 0 };

function bounds({ image, frame, scale }: View) {
  const ready = image.width > 0 && image.height > 0 && frame.width > 0 && frame.height > 0;
  const fit = ready ? Math.min(1, frame.width / image.width, frame.height / image.height) : 1;
  const min = Math.min(0.05, fit);
  const zoom = Math.max(min, scale ?? fit);
  const maxX = Math.max(0, (image.width * zoom - frame.width) / 2);
  const maxY = Math.max(0, (image.height * zoom - frame.height) / 2);
  return { ready, zoom, min, maxX, maxY };
}

function constrain(view: View): View {
  const { zoom, maxX, maxY } = bounds(view);
  return {
    ...view,
    scale: view.scale === null ? null : zoom,
    x: Math.max(-maxX, Math.min(view.x, maxX)),
    y: Math.max(-maxY, Math.min(view.y, maxY))
  };
}

// Offsets are relative to the viewport center. Keep the pixel under the pointer fixed where possible.
function zoomBy(view: View, factor: number, anchor = center): View {
  const { ready, min, zoom } = bounds(view);
  if (!ready) return view;
  const scale = Math.min(MAX_SCALE, Math.max(min, zoom * factor));
  const ratio = scale / zoom;
  return constrain({
    ...view,
    scale,
    x: anchor.x + (view.x - anchor.x) * ratio,
    y: anchor.y + (view.y - anchor.y) * ratio
  });
}

interface ImagePreviewProps {
  src: string;
  alt: string;
  onError: () => void;
  toolbar?: HTMLElement | null;
}

export function ImagePreview({ src, alt, onError, toolbar }: ImagePreviewProps) {
  const { t } = useTranslation("editor");
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<(Point & { id: number }) | null>(null);
  const [view, setView] = useState<View>({ image: empty, frame: empty, scale: null, ...center });
  const { ready, zoom, min, maxX, maxY } = bounds(view);
  const canPan = ready && (maxX > 0 || maxY > 0);
  const fit = () => setView((prev) => ({ ...prev, scale: null, ...center }));

  useLayoutEffect(() => {
    const node = viewport.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setView((prev) => constrain({ ...prev, frame: { width, height } }));
    });
    observer.observe(node);
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? rect.height
            : 1;
      const delta = Math.max(-120, Math.min(120, event.deltaY * unit));
      setView((prev) => zoomBy(prev, Math.exp(-delta * 0.002), anchor));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
    };
  }, []);

  return (
    <>
      <div
        ref={viewport}
        className={`relative size-full touch-none overflow-clip select-none ${canPan ? "cursor-grab active:cursor-grabbing" : ""}`}
        onDoubleClick={fit}
        onPointerDown={(event) => {
          if (!canPan || event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX - view.x, y: event.clientY - view.y };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          const x = event.clientX - start.x;
          const y = event.clientY - start.y;
          setView((prev) => constrain({ ...prev, x, y }));
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) drag.current = null;
        }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          onError={onError}
          onLoad={({ currentTarget }) => {
            const image = { width: currentTarget.naturalWidth, height: currentTarget.naturalHeight };
            // An import and the file watcher can report the same image with different timestamps.
            setView((prev) =>
              prev.image.width === image.width && prev.image.height === image.height
                ? prev
                : { ...prev, image, scale: null, ...center }
            );
          }}
          className="absolute top-1/2 left-1/2 max-w-none"
          style={{
            visibility: ready ? "visible" : "hidden",
            width: view.image.width,
            height: view.image.height,
            transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${zoom})`
          }}
        />
      </div>
      {toolbar &&
        createPortal(
          <>
            <ToolbarHint label={t("image.zoomOut")}>
              <IconButton
                disabled={!ready || zoom <= min}
                onClick={() => setView((prev) => zoomBy(prev, 1 / ZOOM_STEP))}
              >
                <Minus />
              </IconButton>
            </ToolbarHint>
            <ToolbarHint label={t("image.actualSize")}>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-14 px-1 text-xs tabular-nums"
                disabled={!ready}
                onClick={() => setView((prev) => ({ ...prev, scale: 1, ...center }))}
              >
                {ready ? (zoom < 0.01 ? "<1" : Math.round(zoom * 100)) + "%" : "—"}
              </Button>
            </ToolbarHint>
            <ToolbarHint label={t("image.zoomIn")}>
              <IconButton
                disabled={!ready || zoom >= MAX_SCALE}
                onClick={() => setView((prev) => zoomBy(prev, ZOOM_STEP))}
              >
                <Plus />
              </IconButton>
            </ToolbarHint>
            <ToolbarHint label={t("image.fit")}>
              <IconButton disabled={!ready} onClick={fit}>
                <Maximize />
              </IconButton>
            </ToolbarHint>
          </>,
          toolbar
        )}
    </>
  );
}
