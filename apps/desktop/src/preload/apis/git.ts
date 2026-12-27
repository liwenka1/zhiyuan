import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type { GitAction, GitArea, GitComparison, GitCommitDetails, GitLog, GitState } from "@shared/git";
export const gitApi = {
  state: (): Promise<IpcResultDTO<GitState>> => ipcRenderer.invoke("git:state"),
  log: (head: string, offset: number): Promise<IpcResultDTO<GitLog>> => ipcRenderer.invoke("git:log", head, offset),
  commitDetails: (hash: string): Promise<IpcResultDTO<GitCommitDetails>> =>
    ipcRenderer.invoke("git:commit-details", hash),
  compare: (hash: string | null, area: GitArea, file: string): Promise<IpcResultDTO<GitComparison>> =>
    ipcRenderer.invoke("git:compare", hash, area, file),
  change: (action: GitAction): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("git:change", action)
};
