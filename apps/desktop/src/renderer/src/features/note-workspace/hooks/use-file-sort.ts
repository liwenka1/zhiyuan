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

export function useFileSort(workspacePath: string | null) {
  // Independent keys prevent one window from overwriting another workspace's preference.
  const key = workspacePath ? "file-sort:" + normalizeWorkspacePath(workspacePath) : null;
  const { store, rehydrate } = useMemo(() => {
    if (!key) return { store: createStore<FileSort>(() => defaultFileSort) };
    const store = createStore<FileSort>()(persist(() => defaultFileSort, { name: key, merge: readSort }));
    return { store, rehydrate: store.persist?.rehydrate };
  }, [key]);

  useEffect(() => {
    if (!rehydrate) return;
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) void rehydrate();
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key, rehydrate]);

  return {
    fileSort: useStore(store),
    setFileSort: (sort: FileSort) => {
      store.setState(sort);
    }
  };
}
