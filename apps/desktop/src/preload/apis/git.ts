import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type {
  PrivateGitInfo,
  GitAction,
  GitArea,
  GitComparison,
  GitCommitDetails,
  GitLog,
  GitPushPlan,
  GitPushRequest,
  GitPushResult,
  GitPullPreview,
  GitPullRequest,
  GitPullResult,
  GitFileStatus,
  GitRestorePreview,
  GitRestoreRequest,
  GitState,
  GitSync
} from "@shared/git";
export const gitApi = {
  privacy: (): Promise<IpcResultDTO<PrivateGitInfo>> => ipcRenderer.invoke("git:privacy"),
  autoIgnore: (enabled?: boolean): Promise<IpcResultDTO<boolean>> => ipcRenderer.invoke("git:auto-ignore", enabled),
  onPrivacyChanged(callback: (state: PrivateGitInfo) => void) {
    const listener = (_event: Electron.IpcRendererEvent, state: PrivateGitInfo) => callback(state);
    ipcRenderer.on("git:privacy-changed", listener);
    return () => ipcRenderer.removeListener("git:privacy-changed", listener);
  },
  onAutoIgnoreChanged(callback: (enabled: boolean) => void) {
    const listener = (_event: Electron.IpcRendererEvent, enabled: boolean) => callback(enabled);
    ipcRenderer.on("git:auto-ignore-changed", listener);
    return () => ipcRenderer.removeListener("git:auto-ignore-changed", listener);
  },
  fileStatus: (): Promise<IpcResultDTO<GitFileStatus | null>> => ipcRenderer.invoke("git:file-status"),
  previewPull: (head: string, branch: string, resumeKey?: string): Promise<IpcResultDTO<GitPullPreview>> =>
    ipcRenderer.invoke("git:preview-pull", head, branch, resumeKey),
  comparePull: (head: string, branch: string, key: string, file: string): Promise<IpcResultDTO<GitComparison>> =>
    ipcRenderer.invoke("git:compare-pull", head, branch, key, file),
  pull: (request: GitPullRequest): Promise<IpcResultDTO<GitPullResult>> => ipcRenderer.invoke("git:pull", request),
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
