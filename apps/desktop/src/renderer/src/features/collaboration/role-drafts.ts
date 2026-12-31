import { useLayoutEffect, useState, useRef } from "react";
import type { MemoryEntry, MemorySeed, MemorySuggestion, ProjectRole } from "@shared/role-memory";

export type EditPage =
  | { kind: "role"; edit?: ProjectRole; copy?: boolean }
  | { kind: "entry"; entry?: MemoryEntry; draft?: MemorySuggestion; seed?: MemorySeed };

export function draftKey(page: EditPage, owner: string | null) {
  if (page.kind === "role") return JSON.stringify(["role", page.edit?.id, !!page.copy]);
  if (page.entry) return "revise:" + page.entry.id;
  if (page.draft) return "review:" + page.draft.id;
  return JSON.stringify(["new", owner, page.seed?.source, page.seed?.text]);
}

interface DraftFields {
  title: string;
  text: string;
  role?: string | null;
  target?: string;
  dependency?: string;
}
type Position = { field?: string; start: number; end: number; top: number; scroll: number };
export interface DraftItem {
  page: EditPage;
  owner: string | null;
  fields: DraftFields;
  position?: Position;
}

// Scoped to one mounted workspace. No permission/confirmation state is cached.
export class RoleDrafts {
  items = new Map<string, DraftItem>();
  resume?: string;
  activate(key: string) {
    this.resume = key || undefined;
  }
  discard(key: string) {
    this.items.delete(key);
    if (this.resume === key) this.resume = undefined;
  }
}
export type DraftBinding = { store: RoleDrafts; page: EditPage; owner: string | null };
export function useDraftForm({ store, page, owner }: DraftBinding, initial: DraftFields) {
  const key = draftKey(page, owner);
  const [defaults] = useState(initial);
  const [fields, setFields] = useState(() => store.items.get(key)?.fields ?? defaults);
  const savedPosition = useRef<Position>(store.items.get(key)?.position ?? { start: 0, end: 0, top: 0, scroll: 0 });
  const dirty = (Object.keys(defaults) as (keyof DraftFields)[]).some((k) => defaults[k] !== fields[k]);
  useLayoutEffect(() => {
    if (dirty) {
      store.activate(key);
      store.items.set(key, { page, owner, fields, position: savedPosition.current });
    } else store.discard(key);
  }, [store, key, fields, dirty, owner, page]);
  useLayoutEffect(() => {
    const position = savedPosition.current;
    const pane = document.querySelector<HTMLElement>("[data-role-pane]");
    if (!pane) return;
    const restored = !position.field
      ? undefined
      : pane.querySelector<HTMLInputElement | HTMLTextAreaElement>("[" + position.field + "]");
    if (restored) {
      restored.setSelectionRange(position.start, position.end);
      restored.scrollTop = position.top;
    }
    pane.scrollTop = position.scroll;
    function capture(e: Event) {
      const el = e.target;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.selectionStart === null) return;
        position.field = el
          .getAttributeNames()
          .find((n) => /^data-(role-name|role-instructions|memory-title|memory-text)$/.test(n));
        position.start = el.selectionStart;
        position.end = el.selectionEnd ?? el.selectionStart;
        position.top = el.scrollTop;
      }
    }
    const saveScroll = () => {
      position.scroll = pane.scrollTop;
    };
    const events = ["select", "input", "focusout", "keyup", "pointerup", "scroll"];
    events.forEach((evt) => pane.addEventListener(evt, capture, true));
    pane.addEventListener("scroll", saveScroll);
    return () => {
      events.forEach((evt) => pane.removeEventListener(evt, capture, true));
      pane.removeEventListener("scroll", saveScroll);
    };
  }, []);
  // A reply belongs to the exact input sent, not to a later edit or another pane.
  function finish(form: HTMLElement) {
    const saved = store.items.get(key);
    if (saved ? saved.fields !== fields : dirty) return false;
    store.discard(key);
    return form.isConnected;
  }
  return {
    fields,
    dirty,
    finish,
    update: (value: Partial<DraftFields>) => setFields((prev) => ({ ...prev, ...value }))
  };
}
