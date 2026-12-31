import { ActionHint } from "@/components/app/action-hint";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const MAX_HITS = 10000;
export type Matches<T> = { hits: T[]; partial?: boolean; noText?: boolean };
export type FindProps<T> = {
  tools?: HTMLElement | null;
  frame?: Document;
  focus: RefObject<HTMLElement | null>;
  scan: (query: string, signal: AbortSignal) => Matches<T> | Promise<Matches<T>>;
  select: (hit: T | undefined) => void;
};

export function PreviewFind<T>({ tools, frame, focus, scan, select }: FindProps<T>) {
  const { t } = useTranslation("note");
  const { t: editor } = useTranslation("editor");
  const [open, show] = useState(false);
  const [query, change] = useState("");
  const [result, setResult] = useState<Matches<T>>();
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const hits = result?.hits;
  const ready = !!hits?.length;
  const current = hits?.[index];
  const choose = useEffectEvent(select);
  useEffect(() => {
    choose(current);
  }, [current, index]);

  const reveal = () => {
    show(true);
    input.current?.focus();
    input.current?.select();
  };
  const close = () => {
    show(false);
    setResult(undefined);
    setIndex(0);
    change("");
    focus.current?.focus({ preventScroll: true });
  };
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.altKey ||
      e.shiftKey ||
      !(e.metaKey || e.ctrlKey) ||
      e.key.toLowerCase() !== "f"
    )
      return;
    const host = marker.current?.parentElement;
    if (e.target instanceof Element && e.target.closest(".cm-editor, [data-terminal-panel], .xterm")) return;
    if (!host?.clientWidth || !host.clientHeight || !host.closest("[data-current-file]") || host.closest("[inert]"))
      return;
    if (
      e.target instanceof Element &&
      e.target !== input.current &&
      e.target.closest("input,textarea,[contenteditable=true],[role=dialog],[role=menu]") &&
      !e.target.closest("[data-workspace-toolbar]")
    )
      return;
    e.preventDefault();
    reveal();
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener("keydown", handle);
    frame?.addEventListener("keydown", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      frame?.removeEventListener("keydown", handle);
    };
  }, [frame]);
  useEffect(() => {
    if (!open || !query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const next = await scan(query, signal);
        if (!signal.aborted) {
          setIndex(0);
          setResult(next);
        }
      } catch {
        if (!signal.aborted) setResult({ hits: [], partial: true });
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, query, scan]);
  const step = (delta: number) => {
    if (!ready) return;
    if (hits.length === 1) select(hits[0]);
    else setIndex((i) => (i + delta + hits.length) % hits.length);
  };
  return (
    <>
      <span ref={marker} hidden />
      {tools &&
        createPortal(
          <ActionHint>
            <IconButton
              data-preview-find-trigger
              aria-label={t("fileView.find")}
              aria-expanded={open}
              onClick={open ? close : reveal}
            >
              <Search />
            </IconButton>
          </ActionHint>,
          tools
        )}
      {open && (
        <div
          data-preview-find
          role="search"
          aria-label={t("fileView.find")}
          className="bg-background flex shrink-0 items-center gap-1 border-b px-3 pb-2"
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" || e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") close();
              else step(e.shiftKey ? -1 : 1);
            }
          }}
        >
          <style>{`
            ::highlight(preview-match) { background-color: #f6c444; color: #231b06 }
            .pdf-text ::highlight(preview-match) { background-color: #fec842aa; color: transparent }
          `}</style>
          <Input
            ref={input}
            autoFocus
            aria-label={t("fileView.find")}
            placeholder={t("fileView.find")}
            value={query}
            className="h-8 min-w-0 flex-1 text-sm"
            onChange={(e) => {
              change(e.target.value);
              setIndex(0);
              setResult(undefined);
            }}
          />
          <span data-find-count role="status" className="text-muted-foreground shrink-0 px-1 text-xs tabular-nums">
            {query &&
              (!result
                ? "…"
                : result.noText
                  ? t("fileView.noText")
                  : (ready ? index + 1 + " / " + result.hits.length : t("fileView.none")) +
                    (result.partial ? " · " + t("fileView.partial") : ""))}
          </span>
          <ActionHint>
            <IconButton disabled={!ready} aria-label={editor("search.previous")} onClick={() => step(-1)}>
              <ChevronUp />
            </IconButton>
          </ActionHint>
          <ActionHint>
            <IconButton disabled={!ready} aria-label={editor("search.next")} onClick={() => step(1)}>
              <ChevronDown />
            </IconButton>
          </ActionHint>
          <ActionHint>
            <IconButton aria-label={editor("search.close")} onClick={close}>
              <X />
            </IconButton>
          </ActionHint>
        </div>
      )}
    </>
  );
}
