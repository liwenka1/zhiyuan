import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import { useHasPendingMatch } from "../../hooks/use-workspace-match";

export interface Offset {
  top: number;
  left: number;
}
export interface TextAnchor {
  path: number[];
  node: string;
  y: number;
}
interface Positions {
  pdf: Offset & { page: number; scale: number | null; width: number };
  image: { width: number; height: number; x: number; y: number; scale: number | null };
  table: { sheet: string; row: number; offset: Offset };
  document: { page: number; offset: Offset; anchor?: TextAnchor };
  fontSize: number;
  media: number;
  preview: boolean;
  markdown: Offset;
  exported: Offset;
  mdx: Offset;
  editor: Offset;
  source: ReturnType<EditorView["scrollSnapshot"]>;
  selection: { anchor: number; head: number };
}

// Only coordinates live here. Reopening a file still goes through the regular authorized read.
export class ReadingPosition {
  private data: Partial<Positions> = {};
  get<K extends keyof Positions>(key: K) {
    return this.data[key];
  }
  set<K extends keyof Positions>(key: K, value: Positions[K]) {
    this.data[key] = value;
  }
}

export class ReadingHistory {
  private entries = new Map<string, ReadingPosition>();
  lookup(path: string) {
    return this.entries.get(path);
  }
  visit(path: string, entry: ReadingPosition) {
    this.entries.delete(path);
    this.entries.set(path, entry);
    if (this.entries.size > 128) this.entries.delete(this.entries.keys().next().value!);
  }
}
const Context = createContext<ReadingPosition | null>(null);
export function ReadingScope({
  history,
  path,
  children
}: {
  history: ReadingHistory;
  path: string;
  children: ReactNode;
}) {
  const [place] = useState(() => history.lookup(path) ?? new ReadingPosition());
  useLayoutEffect(() => history.visit(path, place), [history, path, place]);
  return <Context value={place}>{children}</Context>;
}
export function usePosition() {
  return useContext(Context);
}

export function offset(el: Element): Offset {
  return { top: el.scrollTop, left: el.scrollLeft };
}

// Wait for the actual layout (Markdown, embedded media and virtualized lines can arrive later).
// A user gesture takes precedence, including before the target range becomes available.
export function followScroll(el: HTMLElement, initial: Offset | undefined, save: (p: Offset) => void) {
  let target = initial;
  let last = offset(el);
  const resize = new ResizeObserver(restore);
  function restore() {
    if (!target || !el.clientWidth || !el.clientHeight) return;
    el.scrollTop = target.top;
    el.scrollLeft = target.left;
    last = offset(el);
    if (Math.abs(target.top - last.top) < 1 && Math.abs(target.left - last.left) < 1) stop();
  }
  function stop() {
    target = undefined;
    resize.disconnect();
  }
  function record() {
    if (!el.clientWidth || !el.clientHeight) return;
    const pos = offset(el);
    if (target && pos.top === last.top && pos.left === last.left) return;
    stop();
    save(pos);
  }
  if (target) {
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    restore();
  }
  const events = el === el.ownerDocument.scrollingElement ? el.ownerDocument : el;
  events.addEventListener("scroll", record);
  el.addEventListener("wheel", stop);
  el.addEventListener("pointerdown", stop);
  return () => {
    record();
    stop();
    events.removeEventListener("scroll", record);
    el.removeEventListener("wheel", stop);
    el.removeEventListener("pointerdown", stop);
  };
}

export function useReadingScroll(
  ref: RefObject<HTMLElement | null>,
  key: "markdown" | "exported" | "mdx",
  active = true
) {
  const place = usePosition();
  useLayoutEffect(() => {
    if (!place || !active || !ref.current) return;
    return followScroll(ref.current, place.get(key) ?? { left: 0, top: 0 }, (p) => place.set(key, p));
  }, [ref, active, key, place]);
}

export function useEditorPosition(
  view: EditorView | null,
  file: string,
  active: boolean,
  outside?: RefObject<HTMLElement | null>
) {
  const place = usePosition();
  const match = useHasPendingMatch(file);
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (match) requested.current = true;
    if (!view || !place || !active || match) return;
    const skip = requested.current;
    requested.current = false;
    const selection = place.get("selection");
    if (!skip && selection && Math.max(selection.head, selection.anchor) <= view.state.doc.length && !view.hasFocus) {
      view.dispatch({ selection });
    }
    // The source editor virtualizes lines. A pixel offset applied before its
    // first measurement would be adjusted again when the font is measured.
    const snapshot = !skip && !outside && place.get("source");
    if (snapshot) view.dispatch({ effects: snapshot });
    const end =
      outside?.current &&
      followScroll(outside.current, skip ? undefined : place.get("editor"), (p) => place.set("editor", p));
    return () => {
      const { anchor, head } = view.state.selection.main;
      place.set("selection", { anchor, head });
      if (!outside) place.set("source", view.scrollSnapshot());
      end?.();
    };
  }, [view, place, active, match, outside]);
}
