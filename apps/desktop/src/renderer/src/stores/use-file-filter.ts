import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { allFiles, notesOnly, parseFileFilter, type FileFilter } from "@/lib/file-filter";
import { normalizeWorkspacePath } from "@/lib/workspace-paths";
import { useViewStore } from "./use-view-store";

// 列表和导入提示共享同一份偏好。每个工作区单独写入，其他窗口通过 storage 事件同步。
const listeners = new Set<(key: string) => void>();
const memory = new Map<string, string>();

function keyFor(path: string | null) {
  return path ? "file-filter:" + normalizeWorkspacePath(path) : null;
}

function snapshot(key: string | null) {
  if (!key) return null;
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function getFileFilter(path: string | null) {
  return parseFileFilter(snapshot(keyFor(path)), useViewStore.getState().showOtherFiles ? allFiles : notesOnly);
}

export function setFileFilter(path: string | null, filter: FileFilter) {
  const key = keyFor(path);
  if (!key) return;
  const value = JSON.stringify(filter);
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
  for (const refresh of listeners) refresh(key);
}

// 仅在切换工作区或偏好变更时访问存储，编辑和滚动时直接复用快照。
function filterSource(key: string | null) {
  let current = snapshot(key);
  return {
    getSnapshot: () => current,
    subscribe(notify: () => void) {
      const refresh = (changed: string | null) => {
        if (changed !== key && changed !== null) return;
        current = snapshot(key);
        notify();
      };
      const onStorage = (event: StorageEvent) => refresh(event.key);
      listeners.add(refresh);
      window.addEventListener("storage", onStorage);
      current = snapshot(key);
      return () => {
        listeners.delete(refresh);
        window.removeEventListener("storage", onStorage);
      };
    }
  };
}

export function useFileFilter(path: string | null) {
  const key = keyFor(path);
  const source = useMemo(() => filterSource(key), [key]);
  const raw = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const legacy = useViewStore((state) => state.showOtherFiles);
  return useMemo(() => parseFileFilter(raw, legacy ? allFiles : notesOnly), [raw, legacy]);
}

function localDay() {
  return new Date().setHours(0, 0, 0, 0);
}

// 保持长时间打开的列表跨日更新，唤醒应用时也校准一次。
export function useLocalDay(active: boolean) {
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    if (!active) return;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      setDay(localDay());
      const midnight = new Date().setHours(24, 0, 0, 0);
      timer = window.setTimeout(refresh, midnight - Date.now());
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearTimeout(timer);
    };
  }, [active]);
  return day;
}
