import type {
  ExportLayoutConfig,
  Theme,
  ThemeMode,
  IpcResultDTO,
  WorkspaceImportResult,
  WorkspaceFolderInfo,
  GitHubConfig,
  GitHubProjectConfigMap,
  GitHubIssuePushRequest,
  GitHubIssuePushResult,
  GitHubAssetUploadRequest,
  GitHubAssetUploadResult,
  ShortcutBinding,
  ShortcutConfig,
  ShortcutId
} from "@shared";

/**
 * 主题 API 接口
 */
export interface ThemeAPI {
  /**
   * 获取当前实际生效的主题（light / dark）
   */
  get: () => Promise<IpcResultDTO<Theme>>;

  /**
   * 获取用户设置的主题模式（light / dark / system）
   */
  getMode: () => Promise<IpcResultDTO<ThemeMode>>;

  /**
   * 设置主题模式
   */
  set: (theme: ThemeMode) => Promise<IpcResultDTO<void>>;

  /**
   * 监听主题变化（系统主题或用户设置变化）
   * @returns 取消监听函数
   */
  onChanged: (callback: (theme: Theme, mode: ThemeMode) => void) => () => void;
}

// 工作区 API 接口
export interface WorkspaceAPI {
  select: (options?: { title?: string; buttonLabel?: string }) => Promise<IpcResultDTO<string | null>>;
  openFile: (options?: {
    title?: string;
    buttonLabel?: string;
  }) => Promise<IpcResultDTO<{ filePath: string; workspacePath: string } | null>>;
  getCurrent: () => Promise<IpcResultDTO<string | null>>;
  beginSwitch: (workspacePath: string | null) => Promise<IpcResultDTO<void>>;
  readSearchBatch: (workspacePath: string, ids: string[]) => Promise<IpcResultDTO<(string | null)[]>>;
  scan: (
    workspacePath: string,
    eagerIds?: string[]
  ) => Promise<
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
  >;
  approveDroppedFile: (filePath: string) => Promise<IpcResultDTO<{ filePath: string; workspacePath: string } | null>>;
  getRecent: () => Promise<IpcResultDTO<string[]>>;
  importMarkdownFiles: (sourcePaths: string[], targetDir: string) => Promise<IpcResultDTO<WorkspaceImportResult>>;
  startDragOut: (filePath: string | string[]) => Promise<IpcResultDTO<void>>;
  onMenuOpenFolder: (callback: () => void) => () => void;
  onMenuOpenFile: (callback: () => void) => () => void;
  onExternalOpen: (callback: (payload: { workspacePath: string; filePath?: string }) => void) => () => void;
}

// 文件 API 接口
export interface FileAPI {
  canRead: (filePath: string) => Promise<IpcResultDTO<boolean>>;
  readPreview: (filePath: string) => Promise<IpcResultDTO<Uint8Array>>;
  read: (filePath: string) => Promise<IpcResultDTO<{ content: string; mtime: number }>>;
  write: (filePath: string, content: string, expectedContent?: string) => Promise<IpcResultDTO<{ mtime: number }>>;
  create: (filePath: string, content: string) => Promise<IpcResultDTO<void>>;
  saveDraftAs: (
    suggestedName: string,
    content: string,
    title: string,
    existingFileMessage?: string
  ) => Promise<IpcResultDTO<boolean>>;
  delete: (filePath: string) => Promise<IpcResultDTO<void>>;
  rename: (oldPath: string, newPath: string) => Promise<IpcResultDTO<void>>;
  copy: (sourcePath: string, destPath: string) => Promise<IpcResultDTO<void>>;
  exists: (filePath: string) => Promise<IpcResultDTO<boolean>>;
  onChanged: (callback: (data: { filePath: string; fullPath: string }) => void) => () => void;
  onAdded: (callback: (data: { filePath: string; fullPath: string }) => void) => () => void;
  onDeleted: (callback: (data: { filePath: string; fullPath: string }) => void) => () => void;
}

export interface WatcherAPI {
  pause: (expectedWorkspacePath?: string) => Promise<IpcResultDTO<void>>;
  resume: (expectedWorkspacePath?: string) => Promise<IpcResultDTO<void>>;
}

// 文件夹 API 接口
export interface FolderAPI {
  create: (folderPath: string) => Promise<IpcResultDTO<void>>;
  delete: (folderPath: string) => Promise<IpcResultDTO<void>>;
  rename: (oldPath: string, newPath: string) => Promise<IpcResultDTO<void>>;
  onAdded: (callback: (data: { folderPath: string; fullPath: string }) => void) => () => void;
  onDeleted: (callback: (data: { folderPath: string; fullPath: string }) => void) => () => void;
}

// Shell API 接口
export interface ShellAPI {
  openNoteLink: (fullPath: string) => Promise<IpcResultDTO<void>>;
  showItemInFolder: (fullPath: string) => Promise<IpcResultDTO<void>>;
  openWith: (fullPath: string) => Promise<IpcResultDTO<void>>;
  openPath: (fullPath: string) => Promise<IpcResultDTO<void>>;
  openExternal: (url: string) => Promise<IpcResultDTO<void>>;
}

// 窗口 API 接口
export interface WindowAPI {
  /**
   * 设置窗口全屏状态
   */
  setFullScreen: (fullScreen: boolean) => Promise<IpcResultDTO<void>>;

  /**
   * 获取窗口全屏状态
   */
  isFullScreen: () => Promise<IpcResultDTO<boolean>>;
  readyToClose: (closeAttempt: number) => Promise<IpcResultDTO<void>>;
  onPrepareClose: (callback: (closeAttempt: number) => void) => () => void;

  /**
   * 新建窗口（显示欢迎页）
   */
  newWindow: () => Promise<IpcResultDTO<void>>;
}

// 导出 API 接口
export interface ExportAPI {
  showSaveDialog: (options: {
    title: string;
    defaultPath: string;
    filters: Array<{ name: string; extensions: string[] }>;
    language?: "zh" | "en";
  }) => Promise<IpcResultDTO<string | null>>;
  saveHTMLFile: (filePath: string, htmlContent: string) => Promise<IpcResultDTO<void>>;
  prepareHtmlPreview: (
    html: string,
    notePath: string | undefined,
    missingLabel: string
  ) => Promise<IpcResultDTO<string>>;
  exportAsPDF: (htmlContent: string, filePath: string, notePath?: string) => Promise<IpcResultDTO<void>>;
  exportAsImage: (
    htmlContent: string,
    filePath: string,
    notePath?: string,
    options?: { width?: number }
  ) => Promise<IpcResultDTO<void>>;
  getDownloadsPath: () => Promise<IpcResultDTO<string>>;
  copyHTMLToClipboard: (
    requestId: number,
    htmlContent: string,
    language?: "zh" | "en"
  ) => Promise<IpcResultDTO<"confirmation-required" | undefined>>;
  copyTextToClipboard: (text: string) => Promise<IpcResultDTO<void>>;
  beginClipboardCopy: (workspacePath: string, notePath?: string) => Promise<IpcResultDTO<number>>;
  copyFullText: (
    requestId: number,
    markdown: string,
    htmlContent: string,
    language: "zh" | "en"
  ) => Promise<IpcResultDTO<"confirmation-required" | undefined>>;
  confirmClipboardCopy: (requestId: number, confirmed: boolean) => Promise<IpcResultDTO<void>>;
  onClipboardCopySuperseded: (callback: (requestId: number) => void) => () => void;
  exportHTMLPackage: (
    htmlContent: string,
    outputPath: string,
    notePath: string | undefined,
    assetsFolder?: string
  ) => Promise<
    IpcResultDTO<{
      filesCount: number;
      copiedFiles: string[];
    }>
  >;
  exportAsPDFPages: (
    htmlContents: string[],
    filePath: string,
    notePath?: string
  ) => Promise<
    IpcResultDTO<{
      pagesCount: number;
    }>
  >;
  exportAsImagePages: (
    htmlContents: string[],
    folderPath: string,
    baseFileName: string,
    notePath?: string,
    options?: { width?: number }
  ) => Promise<
    IpcResultDTO<{
      filesCount: number;
      filePaths: string[];
    }>
  >;
}

// 工具 API 接口
export interface UtilsAPI {
  getLocalResourceToken: () => string;
  /**
   * 获取拖拽文件的本地路径
   * 用于处理文件拖拽到编辑器的场景
   */
  getPathForFile: (file: File) => string;
}

// 配置 API 接口
export interface ConfigAPI {
  /**
   * 获取工作区的置顶笔记列表
   */
  getPinnedNotes: (workspacePath: string) => Promise<IpcResultDTO<string[]>>;

  /**
   * 设置工作区的置顶笔记列表
   */
  setPinnedNotes: (workspacePath: string, noteIds: string[]) => Promise<IpcResultDTO<void>>;

  /**
   * 获取导出主题预设 ID
   */
  getExportThemeId: () => Promise<IpcResultDTO<string>>;

  /**
   * 设置导出主题预设 ID
   */
  setExportThemeId: (themeId: string) => Promise<IpcResultDTO<void>>;

  /**
   * 获取导出布局配置
   */
  getExportLayout: () => Promise<IpcResultDTO<ExportLayoutConfig>>;

  /**
   * 设置导出布局配置（部分更新）
   */
  setExportLayout: (patch: Partial<ExportLayoutConfig>) => Promise<IpcResultDTO<void>>;

  /**
   * 获取快捷键配置
   */
  getShortcuts: () => Promise<IpcResultDTO<ShortcutConfig>>;

  setShortcut: (id: ShortcutId, binding: ShortcutBinding) => Promise<IpcResultDTO<ShortcutConfig>>;
  onShortcutsChanged: (callback: (config: ShortcutConfig) => void) => () => void;

  /**
   * 获取全部 GitHub 项目配置
   */
  getGitHubProjectConfigs: () => Promise<
    IpcResultDTO<{
      projectConfigs: GitHubProjectConfigMap;
      activeProjectKey: string;
    }>
  >;

  /**
   * 获取 GitHub 配置
   */
  getGitHubConfig: (projectKey?: string) => Promise<IpcResultDTO<GitHubConfig>>;

  /**
   * 设置 GitHub 配置
   */
  setGitHubConfig: (config: GitHubConfig, projectKey?: string) => Promise<IpcResultDTO<void>>;

  /**
   * 设置 GitHub 当前选中的项目键
   */
  setGitHubActiveProjectKey: (projectKey: string) => Promise<IpcResultDTO<void>>;

  /**
   * 删除 GitHub 项目配置
   */
  removeGitHubProjectConfig: (projectKey: string) => Promise<IpcResultDTO<void>>;
}

// RSS API 接口
export interface RssAPI {
  import: (
    url: string,
    workspacePath: string
  ) => Promise<
    IpcResultDTO<{
      folderName: string;
      folderPath: string;
      itemCount: number;
    }>
  >;
  update: (folderPath: string) => Promise<IpcResultDTO<{ addedCount: number }>>;
  unsubscribe: (folderPath: string) => Promise<IpcResultDTO<void>>;
}

// URL API 接口
export interface UrlAPI {
  createNote: (
    url: string,
    workspacePath: string,
    folderId?: string
  ) => Promise<
    IpcResultDTO<{
      noteId: string;
      filePath: string;
      title: string;
    }>
  >;
}

// GitHub API 接口
export interface GitHubAPI {
  pushIssue: (payload: GitHubIssuePushRequest) => Promise<IpcResultDTO<GitHubIssuePushResult>>;
  releasePublication: (publicationId: string) => Promise<IpcResultDTO<void>>;
  uploadAsset: (payload: GitHubAssetUploadRequest) => Promise<IpcResultDTO<GitHubAssetUploadResult>>;
}

// 终端 API 接口
export interface TerminalAPI {
  create: (workspacePath?: string) => Promise<IpcResultDTO<{ id: string }>>;
  write: (id: string, data: string) => Promise<IpcResultDTO<void>>;
  resize: (id: string, cols: number, rows: number) => Promise<IpcResultDTO<void>>;
  dispose: (id: string) => Promise<IpcResultDTO<void>>;
  onData: (callback: (payload: { id: string; data: string }) => void) => () => void;
  onExit: (callback: (payload: { id: string; exitCode: number; signal?: number }) => void) => () => void;
}

export interface DiagnosticsAPI {
  reportError: (payload: { source: string; message: string; stack?: string }) => void;
}

// API 集合接口
export interface API {
  theme: ThemeAPI;
  workspace: WorkspaceAPI;
  file: FileAPI;
  folder: FolderAPI;
  watcher: WatcherAPI;
  shell: ShellAPI;
  window: WindowAPI;
  export: ExportAPI;
  utils: UtilsAPI;
  config: ConfigAPI;
  github: GitHubAPI;
  rss: RssAPI;
  url: UrlAPI;
  terminal: TerminalAPI;
  diagnostics: DiagnosticsAPI;
}

declare global {
  interface Window {
    api: API;
  }
}
