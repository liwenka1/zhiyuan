import { gitApi } from "./apis/git";
import { collaborationApi } from "./apis/collaboration";
import { contextBridge } from "electron";
import { observeNativeFileDrops } from "./apis/workspace";
import { observeNativeClipboardCopies } from "./apis/export";
import {
  themeApi,
  workspaceApi,
  fileApi,
  watcherApi,
  folderApi,
  shellApi,
  windowApi,
  exportApi,
  utilsApi,
  configApi,
  githubApi,
  rssApi,
  urlApi,
  terminalApi,
  diagnosticsApi
} from "./apis";

// 聚合所有 API 模块
const api = {
  collaboration: collaborationApi,
  git: gitApi,
  theme: themeApi,
  workspace: workspaceApi,
  file: fileApi,
  watcher: watcherApi,
  folder: folderApi,
  shell: shellApi,
  window: windowApi,
  export: exportApi,
  utils: utilsApi,
  config: configApi,
  github: githubApi,
  rss: rssApi,
  url: urlApi,
  terminal: terminalApi,
  diagnostics: diagnosticsApi
};

if (process.isMainFrame && process.contextIsolated) {
  observeNativeFileDrops(window);
  observeNativeClipboardCopies(window);
  contextBridge.exposeInMainWorld("api", api);
}
