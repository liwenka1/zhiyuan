import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useViewStore } from "@/stores/use-view-store";
import { parentFolderId } from "@/lib/workspace-paths";
import type { Folder } from "@/types";

export function groupFolders(folders: Folder[]) {
  const byParent = new Map<string | null, Folder[]>();
  for (const folder of folders) {
    const parent = parentFolderId(folder.id);
    const siblings = byParent.get(parent);
    if (siblings) siblings.push(folder);
    else byParent.set(parent, [folder]);
  }
  return byParent;
}

function readExpanded(key: string | undefined) {
  if (key) {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(ids)) return new Set<string>(ids.filter((id) => typeof id === "string"));
    } catch {
      // Navigation is still available when the storage area is unavailable.
    }
  }
  return new Set<string>();
}

export function useFolderTree(
  folders: Folder[],
  workspacePath: string | undefined,
  selected: string | null,
  visible: boolean,
  request: number
) {
  const storageKey = workspacePath && `folder-tree:${workspacePath}`;
  const [expanded, setExpanded] = useState(() => readExpanded(storageKey));
  const viewport = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const byParent = useMemo(() => groupFolders(folders), [folders]);
  const rows = useMemo(() => {
    const result: Folder[] = [];
    const visit = (parent: string | null) => {
      for (const folder of byParent.get(parent) ?? []) {
        result.push(folder);
        if (expanded.has(folder.id)) visit(folder.id);
      }
    };
    visit(null);
    return result;
  }, [byParent, expanded]);

  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify([...expanded]));
    } catch {
      // Keep the current session's state in memory.
    }
  }, [expanded, storageKey]);

  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getItemKey,
    getScrollElement: () => viewport.current,
    estimateSize: () => 36,
    overscan: 6,
    enabled: rows.length > 50
  });

  const previousRequest = useRef(request);
  const pending = useRef<{ id: string | null; focus: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    pending.current = {
      id: selected,
      focus: previousRequest.current !== request && useViewStore.getState().focusRevealedFolder
    };
    previousRequest.current = request;
    if (!selected) return;
    setExpanded((current) => {
      let next = current;
      for (let parent = parentFolderId(selected); parent; parent = parentFolderId(parent)) {
        if (next.has(parent)) continue;
        if (next === current) next = new Set(current);
        next.add(parent);
      }
      return next;
    });
  }, [request, selected, visible]);

  function revealPending() {
    const target = pending.current;
    if (!target || !visible) return;
    const button = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[data-folder-id]") ?? []).find(
      (element) => element.dataset.folderId === (target.id ?? "")
    );
    if (!button) {
      // Scroll first, then focus after the virtual row has mounted.
      const index = rows.findIndex((folder) => folder.id === target.id);
      if (index >= 0 && rows.length > 50) virtualizer.scrollToIndex(index);
      return;
    }
    pending.current = null;
    button.scrollIntoView?.({ block: "nearest" });
    if (target.focus) button.focus({ preventScroll: true });
  }

  useLayoutEffect(revealPending);

  function focusRow(index: number) {
    if (index < -1 || index >= rows.length) return;
    pending.current = { id: rows[index]?.id ?? null, focus: true };
    revealPending();
  }

  const items =
    rows.length > 50 ? virtualizer.getVirtualItems() : rows.map((_, index) => ({ index, start: index * 36 }));
  return { viewport, root, rows, items, expanded, toggle, byParent, focusRow };
}
