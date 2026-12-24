import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";

export const fileApi = {
  readPreview: (filePath: string): Promise<IpcResultDTO<Uint8Array>> =>
    ipcRenderer.invoke("file:readPreview", filePath),
  canRead: (filePath: string): Promise<IpcResultDTO<boolean>> => ipcRenderer.invoke("file:canRead", filePath),

  /**
   * 读取文件
   */
  read: (filePath: string): Promise<IpcResultDTO<{ content: string; mtime: number }>> =>
    ipcRenderer.invoke("file:read", filePath),

  /**
   * 写入文件
   */
  write: (filePath: string, content: string, expectedContent?: string): Promise<IpcResultDTO<{ mtime: number }>> =>
    ipcRenderer.invoke("file:write", filePath, content, expectedContent),

  /**
   * 创建文件
   */
  create: (filePath: string, content: string): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("file:create", filePath, content),

  saveDraftAs: (
    suggestedName: string,
    content: string,
    title: string,
    existingFileMessage?: string
  ): Promise<IpcResultDTO<boolean>> =>
    ipcRenderer.invoke("file:saveDraftAs", suggestedName, content, title, existingFileMessage),

  /**
   * 删除文件
   */
  delete: (filePath: string): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("file:delete", filePath),

  /**
   * 重命名文件
   */
  rename: (oldPath: string, newPath: string): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("file:rename", oldPath, newPath),

  /**
   * 复制文件
   */
  copy: (sourcePath: string, destPath: string): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("file:copy", sourcePath, destPath),

  /**
   * 检查文件是否存在
   */
  exists: (filePath: string): Promise<IpcResultDTO<boolean>> => ipcRenderer.invoke("file:exists", filePath),

  /**
   * 监听文件变化
   */
  onChanged: (callback: (data: { filePath: string; fullPath: string }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { filePath: string; fullPath: string }) => {
      callback(data);
    };
    ipcRenderer.on("file:changed", listener);
    return () => {
      ipcRenderer.removeListener("file:changed", listener);
    };
  },

  /**
   * 监听文件添加
   */
  onAdded: (callback: (data: { filePath: string; fullPath: string }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { filePath: string; fullPath: string }) => {
      callback(data);
    };
    ipcRenderer.on("file:added", listener);
    return () => {
      ipcRenderer.removeListener("file:added", listener);
    };
  },

  /**
   * 监听文件删除
   */
  onDeleted: (callback: (data: { filePath: string; fullPath: string }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { filePath: string; fullPath: string }) => {
      callback(data);
    };
    ipcRenderer.on("file:deleted", listener);
    return () => {
      ipcRenderer.removeListener("file:deleted", listener);
    };
  }
};
