import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type { ShareNotes, ReviewAction, ReviewSession, ConnectionAction, CodexConnection } from "@shared/collaboration";

export const collaborationApi = {
  connection: (action: ConnectionAction): Promise<IpcResultDTO<CodexConnection>> =>
    ipcRenderer.invoke("collaboration:connection", action),
  onConnectionChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:connectionChanged", listener);
    return () => ipcRenderer.removeListener("collaboration:connectionChanged", listener);
  },
  start: (request: ShareNotes): Promise<IpcResultDTO<ReviewSession>> =>
    ipcRenderer.invoke("collaboration:start", request),
  get: (): Promise<IpcResultDTO<ReviewSession | null>> => ipcRenderer.invoke("collaboration:get"),
  stop: (task: string): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("collaboration:stop", task),
  decide: (action: ReviewAction): Promise<IpcResultDTO<ReviewSession>> =>
    ipcRenderer.invoke("collaboration:decide", action),
  onChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:changed", listener);
    return () => ipcRenderer.removeListener("collaboration:changed", listener);
  }
};
