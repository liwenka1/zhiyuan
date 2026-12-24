/**
 * Shell IPC wrapper
 */

import { unwrapIpcResult } from "@/lib/ipc-utils";

export const shellIpc = {
  showItemInFolder: async (fullPath: string) => unwrapIpcResult(await window.api.shell.showItemInFolder(fullPath)),

  openPath: async (fullPath: string) => unwrapIpcResult(await window.api.shell.openPath(fullPath)),
  openWith: async (fullPath: string) => unwrapIpcResult(await window.api.shell.openWith(fullPath)),

  openNoteLink: async (fullPath: string) => unwrapIpcResult(await window.api.shell.openNoteLink(fullPath)),

  openExternal: async (url: string) => unwrapIpcResult(await window.api.shell.openExternal(url))
};
