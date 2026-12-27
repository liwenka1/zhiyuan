import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type {
  GitAction,
  GitArea,
  GitComparison,
  GitCommitDetails,
  GitLog,
  GitRestorePreview,
  GitRestoreRequest,
  GitState
} from "@shared/git";
export const gitApi = {
  state: (): Promise<IpcResultDTO<GitState>> => ipcRenderer.invoke("git:state"),
  log: (head: string, offset: number): Promise<IpcResultDTO<GitLog>> => ipcRenderer.invoke("git:log", head, offset),
  commitDetails: (hash: string): Promise<IpcResultDTO<GitCommitDetails>> =>
    ipcRenderer.invoke("git:commit-details", hash),
  compare: (hash: string | null, area: GitArea, file: string): Promise<IpcResultDTO<GitComparison>> =>
    ipcRenderer.invoke("git:compare", hash, area, file),
  previewRestore: (request: GitRestoreRequest): Promise<IpcResultDTO<GitRestorePreview>> =>
    ipcRenderer.invoke("git:preview-restore", request),
  change: (action: GitAction): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("git:change", action)
};
