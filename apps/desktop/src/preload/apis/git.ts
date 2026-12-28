import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type {
  GitAction,
  GitArea,
  GitComparison,
  GitCommitDetails,
  GitLog,
  GitPushPlan,
  GitPushRequest,
  GitPushResult,
  GitRestorePreview,
  GitRestoreRequest,
  GitState,
  GitSync
} from "@shared/git";
export const gitApi = {
  state: (): Promise<IpcResultDTO<GitState>> => ipcRenderer.invoke("git:state"),
  refreshRefs: (head: string, branch: string): Promise<IpcResultDTO<GitState | { kind: "sync"; sync: GitSync }>> =>
    ipcRenderer.invoke("git:refresh-refs", head, branch),
  onRefsChanged: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("git:refs-changed", listener);
    // The renderer can be torn down while a subscription is being attached or released.
    const watch = (enabled: boolean) => ipcRenderer.invoke("git:watch-refs", enabled).catch(() => {});
    void watch(true);
    return () => {
      ipcRenderer.removeListener("git:refs-changed", listener);
      void watch(false);
    };
  },
  log: (head: string, offset: number): Promise<IpcResultDTO<GitLog>> => ipcRenderer.invoke("git:log", head, offset),
  commitDetails: (hash: string): Promise<IpcResultDTO<GitCommitDetails>> =>
    ipcRenderer.invoke("git:commit-details", hash),
  compare: (hash: string | null, area: GitArea, file: string): Promise<IpcResultDTO<GitComparison>> =>
    ipcRenderer.invoke("git:compare", hash, area, file),
  previewRestore: (request: GitRestoreRequest): Promise<IpcResultDTO<GitRestorePreview>> =>
    ipcRenderer.invoke("git:preview-restore", request),
  pushPlan: (head: string, branch: string): Promise<IpcResultDTO<GitPushPlan>> =>
    ipcRenderer.invoke("git:push-plan", head, branch),
  push: (request: GitPushRequest): Promise<IpcResultDTO<GitPushResult>> => ipcRenderer.invoke("git:push", request),
  change: (action: GitAction): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("git:change", action)
};
