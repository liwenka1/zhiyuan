import { create, type StateCreator } from "zustand";
import { keepOnHotReload } from "./hot-state";
import { canLeaveWorkspace } from "@/lib/workspace-drafts";
import { normalizeWorkspacePath } from "@/lib/workspace-paths";
import { hasBackgroundSaves, waitForBackgroundSaves } from "./note-store/operation-guard";

interface WorkspaceStore {
  // 状态
  workspacePath: string | null;
  pendingFilePaths: string[];
  isLoading: boolean;
  // Only used as the initial filter when no workspace preference exists.
  openedWithoutMarkdown: boolean;
  revision: number;

  // 操作方法
  setWorkspacePath: (path: string | null, filePath?: string | null) => Promise<void>;
  setPendingFilePaths: (paths: string[]) => void;
  setLoading: (loading: boolean, openedWithoutMarkdown?: boolean) => void;
}

let workspaceRequest: Pick<WorkspaceStore, "workspacePath" | "pendingFilePaths"> | undefined;

const initializeWorkspace: StateCreator<WorkspaceStore> = (set, get) => ({
  // 初始状态
  workspacePath: null,
  pendingFilePaths: [],
  isLoading: false,
  openedWithoutMarkdown: false,
  revision: 0,

  // 操作方法
  setWorkspacePath: async (path, filePath = null) => {
    const current = get();
    const queuedPaths =
      workspaceRequest?.workspacePath === path
        ? workspaceRequest.pendingFilePaths
        : current.workspacePath === path
          ? current.pendingFilePaths
          : [];
    const requestedPath = filePath ? normalizeWorkspacePath(filePath) : null;
    const pendingFilePaths =
      path && filePath && requestedPath?.startsWith(`${normalizeWorkspacePath(path)}/`)
        ? [...queuedPaths.filter((queued) => normalizeWorkspacePath(queued) !== requestedPath), filePath]
        : queuedPaths;
    const request = { workspacePath: path, pendingFilePaths };
    workspaceRequest = request;
    // Keep the source identity and editor writable until publishing has committed its association.
    while (get().workspacePath !== path && hasBackgroundSaves()) {
      await waitForBackgroundSaves();
      if (request !== workspaceRequest) return;
    }
    workspaceRequest = undefined;
    if (get().workspacePath !== path && typeof window !== "undefined") {
      if (!canLeaveWorkspace()) return;
      // Invalidate pending copies while the old workspace is still bound for saving and scanning.
      void window.api?.workspace?.beginSwitch?.(path).catch(() => {});
    }
    // With no publication in flight this remains synchronous, before React can dispatch old-editor events.
    set((state) => {
      return state.workspacePath === path
        ? state.pendingFilePaths === pendingFilePaths
          ? state
          : { pendingFilePaths }
        : {
            workspacePath: path,
            pendingFilePaths,
            openedWithoutMarkdown: false,
            isLoading: path !== null,
            revision: state.revision + 1
          };
    });
  },
  setPendingFilePaths: (paths) => set({ pendingFilePaths: paths }),
  setLoading: (loading, openedWithoutMarkdown = get().openedWithoutMarkdown) =>
    set({ isLoading: loading, openedWithoutMarkdown })
});

export const useWorkspaceStore = keepOnHotReload(import.meta.hot?.data, "workspace", () => create(initializeWorkspace));
