import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";

export const windowApi = {
  /**
   * 设置窗口全屏状态
   */
  setFullScreen: (fullScreen: boolean): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("window:setFullScreen", fullScreen),

  /**
   * 获取窗口全屏状态
   */
  isFullScreen: (): Promise<IpcResultDTO<boolean>> => ipcRenderer.invoke("window:isFullScreen"),

  edit: (action: "copy" | "cut" | "paste"): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("window:edit", action),

  cancelClose: (closeAttempt: number): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("window:cancelClose", closeAttempt),

  readyToClose: (closeAttempt: number): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("window:readyToClose", closeAttempt),

  onPrepareClose: (callback: (closeAttempt: number) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, closeAttempt: number) => callback(closeAttempt);
    ipcRenderer.on("window:prepare-close", listener);
    return () => ipcRenderer.removeListener("window:prepare-close", listener);
  },

  /**
   * 新建窗口（显示欢迎页）
   */
  newWindow: (): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("window:new")
};
