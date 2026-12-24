/**
 * Workspace IPC wrapper
 */

import { unwrapIpcResult } from "@/lib/ipc-utils";

export const workspaceIpc = {
  select: async (options?: { title?: string; buttonLabel?: string }) =>
    unwrapIpcResult(await window.api.workspace.select(options)),

  openFile: async (options?: { title?: string; buttonLabel?: string }) =>
    unwrapIpcResult(await window.api.workspace.openFile(options)),

  getCurrent: async () => unwrapIpcResult(await window.api.workspace.getCurrent()),

  scan: async (workspacePath: string, eagerIds?: string[]) =>
    unwrapIpcResult(await window.api.workspace.scan(workspacePath, eagerIds)),

  readSearchBatch: async (workspacePath: string, ids: string[]) =>
    unwrapIpcResult(await window.api.workspace.readSearchBatch(workspacePath, ids)),

  approveDroppedFile: async (filePath: string) =>
    unwrapIpcResult(await window.api.workspace.approveDroppedFile(filePath)),

  getRecent: async () => unwrapIpcResult(await window.api.workspace.getRecent()),

  importMarkdownFiles: async (sourcePaths: string[], targetDir: string) =>
    unwrapIpcResult(await window.api.workspace.importMarkdownFiles(sourcePaths, targetDir)),

  startDragOut: async (filePath: string | string[]) =>
    unwrapIpcResult(await window.api.workspace.startDragOut(filePath)),

  onMenuOpenFolder: window.api.workspace.onMenuOpenFolder,
  onMenuOpenFile: window.api.workspace.onMenuOpenFile,
  onExternalOpen: window.api.workspace.onExternalOpen
};
