import { BrowserWindow } from "electron";
import { handleAppIpc } from "../security/app-ipc";
import { ipcOk, ipcErr } from "./ipc-result";
import type { IpcResultDTO } from "@shared";
import { windowManager } from "../window-manager";

/**
 * 注册窗口相关的 IPC 处理器
 */
export function registerWindowHandlers(): void {
  // Use the native edit command on the requesting window. Do not expose a clipboard reader.
  handleAppIpc("window:edit", (event, action: string): IpcResultDTO<void> => {
    if (action !== "cut" && action !== "copy" && action !== "paste")
      return ipcErr("无效的编辑操作", "INVALID_EDIT_ACTION");
    event.sender[action]();
    return ipcOk(undefined);
  });
  handleAppIpc("window:cancelClose", (event, closeAttempt: number): IpcResultDTO<void> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !Number.isSafeInteger(closeAttempt) || closeAttempt < 1)
      return ipcErr("无效的关闭请求", "WINDOW_INVALID_CLOSE_ATTEMPT");
    windowManager.cancelClose(win.id, closeAttempt);
    return ipcOk(undefined);
  });
  handleAppIpc("window:readyToClose", (event, closeAttempt: number): IpcResultDTO<void> => {
    try {
      if (!Number.isInteger(closeAttempt) || closeAttempt < 1) {
        return ipcErr("无效的关闭请求", "WINDOW_INVALID_CLOSE_ATTEMPT");
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return ipcErr("无法获取窗口实例", "WINDOW_NOT_FOUND");
      setImmediate(() => windowManager.allowClose(win.id, closeAttempt));
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "WINDOW_READY_TO_CLOSE_FAILED");
    }
  });

  // 设置窗口全屏状态
  handleAppIpc("window:setFullScreen", (event, fullScreen: boolean): IpcResultDTO<void> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return ipcErr("无法获取窗口实例", "WINDOW_NOT_FOUND");
    }
    win.setFullScreen(fullScreen);
    return ipcOk(undefined);
  });

  // 获取窗口全屏状态
  handleAppIpc("window:isFullScreen", (event): IpcResultDTO<boolean> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return ipcErr("无法获取窗口实例", "WINDOW_NOT_FOUND");
    }
    return ipcOk(win.isFullScreen());
  });
}
