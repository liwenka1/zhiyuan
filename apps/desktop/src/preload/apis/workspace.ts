import { ipcRenderer, webUtils } from "electron";
import type { IpcResultDTO, WorkspaceImportResult, WorkspaceFolderInfo } from "@shared";

type ExternalOpenPayload = { workspacePath: string; filePath?: string };
const externalOpenListeners = new Set<(payload: ExternalOpenPayload) => void>();
const pendingExternalOpens: ExternalOpenPayload[] = [];
let deliveringExternalOpens = false;
let droppedFilePaths = new Set<string>();

export function observeNativeFileDrops(target: Window): void {
  // Capture before the renderer handles the drop. Only the isolated preload can grant these paths.
  target.addEventListener(
    "drop",
    (event) => {
      if (!event.isTrusted) return;
      const paths = new Set<string>();
      for (const file of Array.from(event.dataTransfer?.files ?? [])) {
        try {
          const filePath = webUtils.getPathForFile(file);
          if (filePath) paths.add(filePath);
        } catch {
          // An unreadable item can share a drop with other local files.
        }
      }
      droppedFilePaths = paths;
      setTimeout(() => paths.clear(), 0);
    },
    true
  );
}

function consumeDroppedPaths(paths: unknown): boolean {
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    new Set(paths).size !== paths.length ||
    !paths.every((filePath) => droppedFilePaths.has(filePath))
  ) {
    return false;
  }
  for (const filePath of paths) droppedFilePaths.delete(filePath);
  return true;
}

const dropDenied = {
  ok: false,
  error: { message: "File path was not granted by a native drop", code: "WORKSPACE_DROP_NOT_AUTHORIZED" }
} as const;

function deliverPendingExternalOpens(): void {
  if (deliveringExternalOpens) return;
  deliveringExternalOpens = true;
  try {
    while (externalOpenListeners.size > 0) {
      const payload = pendingExternalOpens.shift();
      if (!payload) break;
      for (const listener of [...externalOpenListeners]) listener(payload);
    }
  } finally {
    deliveringExternalOpens = false;
  }
}

// Preload runs before page load finishes; React may subscribe after the startup event arrives.
ipcRenderer.on("workspace:external-open", (_event: Electron.IpcRendererEvent, payload: ExternalOpenPayload) => {
  pendingExternalOpens.push(payload);
  deliverPendingExternalOpens();
});

export const workspaceApi = {
  /**
   * 选择工作区文件夹
   */
  select: (options?: { title?: string; buttonLabel?: string }): Promise<IpcResultDTO<string | null>> =>
    ipcRenderer.invoke("workspace:select", options),

  /**
   * 获取当前工作区路径
   */
  getCurrent: (): Promise<IpcResultDTO<string | null>> => ipcRenderer.invoke("workspace:getCurrent"),

  beginSwitch: (workspacePath: string | null): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("workspace:begin-switch", workspacePath),

  /**
   * 扫描工作区
   */
  scan: (
    workspacePath: string,
    eagerIds?: string[]
  ): Promise<
    IpcResultDTO<{
      folders: WorkspaceFolderInfo[];
      notes: Array<{
        id: string;
        title: string;
        content: string;
        deferred?: { bytes: number };
        fileName: string;
        filePath: string;
        folderId: string | null;
        createdAt: string;
        updatedAt: string;
      }>;
    } | null>
  > => ipcRenderer.invoke("workspace:scan", workspacePath, eagerIds),

  readSearchBatch: (workspacePath: string, ids: string[]): Promise<IpcResultDTO<(string | null)[]>> =>
    ipcRenderer.invoke("workspace:read-search-batch", workspacePath, ids),

  /**
   * 验证并批准从系统拖入的 Markdown 文件所在目录
   */
  approveDroppedFile: async (
    filePath: string
  ): Promise<IpcResultDTO<{ filePath: string; workspacePath: string } | null>> =>
    typeof filePath === "string" && filePath.toLowerCase().endsWith(".md") && consumeDroppedPaths([filePath])
      ? ipcRenderer.invoke("workspace:approveDroppedFile", filePath)
      : dropDenied,

  /**
   * 打开文件对话框，选择 .md 文件
   */
  openFile: (options?: {
    title?: string;
    buttonLabel?: string;
  }): Promise<IpcResultDTO<{ filePath: string; workspacePath: string } | null>> =>
    ipcRenderer.invoke("workspace:openFile", options),

  /**
   * 获取最近打开的工作区
   */
  getRecent: (): Promise<IpcResultDTO<string[]>> => ipcRenderer.invoke("workspace:getRecent"),

  /**
   * 导入拖入的工作区文件或目录
   */
  importMarkdownFiles: async (
    sourcePaths: string[],
    targetDir: string
  ): Promise<IpcResultDTO<WorkspaceImportResult>> =>
    consumeDroppedPaths(sourcePaths)
      ? ipcRenderer.invoke("workspace:importMarkdownFiles", sourcePaths, targetDir)
      : dropDenied,

  /**
   * 将工作区内文件拖出到系统（Copy-out）
   */
  startDragOut: (filePath: string | string[]): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("workspace:startDragOut", filePath),

  /**
   * 监听菜单「打开文件夹」事件
   */
  onMenuOpenFolder: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:openFolder", listener);
    return () => ipcRenderer.removeListener("menu:openFolder", listener);
  },

  /**
   * 监听菜单「打开文件」事件
   */
  onMenuOpenFile: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:openFile", listener);
    return () => ipcRenderer.removeListener("menu:openFile", listener);
  },

  /**
   * 监听外部打开（拖拽到图标等）事件
   */
  onExternalOpen: (callback: (payload: ExternalOpenPayload) => void): (() => void) => {
    const listener = (payload: ExternalOpenPayload) => callback(payload);
    externalOpenListeners.add(listener);
    deliverPendingExternalOpens();
    return () => {
      externalOpenListeners.delete(listener);
    };
  }
};
