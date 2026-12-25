import { useEffect, useMemo } from "react";
import { createStore, useStore } from "zustand";
import { persist } from "zustand/middleware";
import { normalizeWorkspacePath } from "@/lib/workspace-paths";
import { defaultFileSort, sortDirections, sortFields, type FileSort } from "../lib/file-sort";

function readSort(saved: unknown): FileSort {
  if (!saved || typeof saved !== "object" || !("field" in saved) || !("direction" in saved)) return defaultFileSort;
  const field = sortFields.find((field) => field === saved.field);
  const direction = sortDirections.find((direction) => direction === saved.direction);
  return field && direction ? { field, direction } : defaultFileSort;
}

export const fileListLayouts = ["standard", "compact"] as const;
export type FileListLayout = (typeof fileListLayouts)[number];

const defaultLayout: { layout: FileListLayout } = { layout: "standard" };

function readLayout(saved: unknown): typeof defaultLayout {
  return saved && typeof saved === "object" && "layout" in saved && saved.layout === "compact"
    ? { layout: "compact" }
    : defaultLayout;
}

// Separate keys so switching layout never overwrites sorting, including from another window.
function useWorkspacePreference<T extends object>(
  workspacePath: string | null,
  prefix: string,
  initial: T,
  read: (saved: unknown) => T
) {
  const key = workspacePath ? prefix + normalizeWorkspacePath(workspacePath) : null;
  const { store, rehydrate } = useMemo(() => {
    if (!key) return { store: createStore<T>(() => initial) };
    const store = createStore<T>()(persist(() => initial, { name: key, merge: read }));
    return { store, rehydrate: store.persist?.rehydrate };
  }, [initial, key, read]);

  useEffect(() => {
    if (!rehydrate) return;
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) void rehydrate();
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key, rehydrate]);

  return store;
}

export function useFileSort(workspacePath: string | null) {
  const store = useWorkspacePreference(workspacePath, "file-sort:", defaultFileSort, readSort);
  return {
    fileSort: useStore(store),
    setFileSort: (sort: FileSort) => {
      store.setState(sort);
    }
  };
}

export function useFileListLayout(workspacePath: string | null) {
  const store = useWorkspacePreference(workspacePath, "file-list-layout:", defaultLayout, readLayout);
  return {
    layout: useStore(store).layout,
    setLayout: (layout: FileListLayout) => store.setState({ layout })
  };
}
