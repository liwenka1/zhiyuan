import { createPortal } from "react-dom";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { staticDocument } from "./safe-html";
import { PageControls } from "./page-controls";
import { followScroll, usePosition, type TextAnchor } from "./reading-position";
import { PreviewMode } from "./preview-mode";
import { usePreviewReady } from "./preview-transition";
import { PreviewFind, MAX_HITS } from "./preview-find";
import { revealRange, textRanges } from "./text-find";
import { useTranslation } from "react-i18next";
import { Menu } from "@base-ui/react/menu";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu";

type Match = { page: number; index: number; query: string; range?: Range };

// A path within the inert document survives reflow without retaining any DOM or text.
function textAnchor(doc: Document): TextAnchor | undefined {
  const { clientWidth, clientHeight, scrollTop } = doc.documentElement;
  if (!scrollTop || !clientWidth || !clientHeight || !doc.elementFromPoint) return;
  for (const y of [10, 32, 64, 96]) {
    const el = doc.elementFromPoint(clientWidth / 2, y)?.closest("p,li,pre,tr,h1,h2,h3,h4,h5,h6,blockquote,figure");
    if (!el) continue;
    const path: number[] = [];
    for (let child: Element | null = el; child && child !== doc.body; child = child.parentElement) {
      if (!child.parentElement) return;
      path.unshift(Array.prototype.indexOf.call(child.parentElement.children, child));
    }
    return { path, node: el.tagName, y: el.getBoundingClientRect().top };
  }
  return undefined;
}
function anchorTop(doc: Document, anchor: TextAnchor | undefined, fallback: number) {
  if (!anchor) return fallback;
  let el: Element = doc.body;
  for (const n of anchor.path) {
    if (!el.children[n]) return fallback;
    el = el.children[n];
  }
  return el.tagName === anchor.node
    ? doc.documentElement.scrollTop + el.getBoundingClientRect().top - anchor.y
    : fallback;
}
function BookSize({ size, change }: { size: number; change: (size: number) => void }) {
  const { t } = useTranslation("note");
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        data-reading-size
        aria-label={t("fileView.fontSize") + " · " + size}
        render={<Button size="sm" variant="ghost" className="h-7 text-xs tabular-nums" />}
      >
        Aa {size}
      </Menu.Trigger>
      <ContextMenuContent side="bottom" align="end" sideOffset={4} alignOffset={0} className="min-w-28">
        {[14, 16, 18, 20, 24, 28].map((v) => (
          <ContextMenuItem key={v} data-font-option={v} onClick={() => change(v)}>
            {v} px {v === size && <Check className="text-primary ml-auto" />}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </Menu.Root>
  );
}
interface Props {
  pages: string[];
  title: string;
  tools?: HTMLElement | null;
  sourceMode?: boolean;
  book?: boolean;
}

export function StaticReader({ pages, title, tools, sourceMode, book }: Props) {
  const place = usePosition();
  const [size, resize] = useState(() => place?.get("fontSize") ?? 16);
  const [page, setPage] = useState(() => Math.min(pages.length, place?.get("document")?.page ?? 1));
  const [hit, select] = useState<Match>();
  const iframe = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState<{ doc: Document; page: number }>();
  const current = loaded?.page === page ? loaded.doc : undefined;
  function turn(next: number) {
    if (page === next) return;
    // Returning to the same page before the intermediate load completes
    // still creates a new iframe. Never reuse the detached document.
    setLoaded(undefined);
    setPage(next);
  }
  const src = useMemo(() => staticDocument(pages[page - 1]), [pages, page]);
  usePreviewReady(!!current);
  useLayoutEffect(() => {
    if (!current || iframe.current?.contentDocument !== current) return;
    const last = place?.get("document");
    const el = current.documentElement;
    if (book) {
      current.body.style.setProperty("font-size", size + "px");
      place?.set("fontSize", size);
    }
    const initial =
      last?.page === page
        ? { ...last.offset, top: anchorTop(current, last.anchor, last.offset.top) }
        : { top: 0, left: 0 };
    place?.set("document", { page, offset: initial, anchor: last?.page === page ? last.anchor : undefined });
    // Capture the block on departure only. Scrolling itself is constant-time.
    const end = followScroll(el, initial, (offset) => place?.set("document", { page, offset }));
    return () => {
      end();
      const pos = place?.get("document");
      if (pos?.page === page && el.clientWidth && el.clientHeight)
        place?.set("document", { ...pos, anchor: textAnchor(current) });
    };
  }, [page, current, place, book, size]);
  useLayoutEffect(() => {
    if (!current || hit?.page !== page || iframe.current?.contentDocument !== current) return;
    const range = hit.range ?? textRanges(current.body, hit.query).hits[hit.index];
    return range && revealRange(current.body, range, current.documentElement);
  }, [hit, current, page]);

  const scan = useCallback(
    async (query: string, signal: AbortSignal) => {
      const hits: Match[] = [];
      for (let i = 0; i < pages.length; i++) {
        if (signal.aborted) break;
        // Only search the same static content that is available for viewing.
        const body =
          (pages.length === 1 && iframe.current?.contentDocument?.body) ||
          new DOMParser().parseFromString(staticDocument(pages[i]), "text/html").body;
        const matches = textRanges(body, query);
        for (let index = 0; index < matches.hits.length; index++) {
          if (hits.length === MAX_HITS) return { hits, partial: true };
          hits.push({ page: i + 1, index, query, range: pages.length === 1 ? matches.hits[index] : undefined });
        }
        if (matches.partial) return { hits, partial: true };
        if (i % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return { hits };
    },
    [pages]
  );

  return (
    <div data-office-preview={sourceMode ? undefined : ""} className="flex size-full min-w-0 flex-col">
      {tools &&
        !sourceMode &&
        createPortal(
          <>
            <PreviewMode notice="contentOnly" />
            {book && <BookSize size={size} change={resize} />}
            {pages.length > 1 && (
              <PageControls
                page={page}
                count={pages.length}
                onPage={(p) => {
                  select(undefined);
                  turn(p);
                }}
              />
            )}
          </>,
          tools
        )}
      <PreviewFind
        tools={tools}
        frame={current}
        focus={iframe}
        scan={scan}
        select={(match) => {
          select(match && { ...match });
          if (match) turn(match.page);
        }}
      />
      {/* Only the host reads the scroll offset and marks text. No scripts, navigation, forms or external assets. */}
      <iframe
        key={page}
        ref={iframe}
        data-static-html={sourceMode || undefined}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        aria-label={title}
        className="min-h-0 w-full flex-1 border-0"
        srcDoc={src}
        onLoad={(e) => {
          const doc = e.currentTarget.contentDocument;
          if (doc?.body) setLoaded({ doc, page });
        }}
      />
    </div>
  );
}
