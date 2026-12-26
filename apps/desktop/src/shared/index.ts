/**
 * 共享模块统一导出
 * 供主进程、渲染进程和 preload 使用
 */

export type {
  Theme,
  ThemeMode,
  ThemeSnapshot,
  AccentPreference,
  AccentPreset,
  SurfacePreference,
  SurfacePreset
} from "./theme";
export {
  ThemeColors,
  themeSurfaces,
  accentPresets,
  defaultAccent,
  parseAccent,
  surfacePresets,
  defaultSurface,
  parseSurface
} from "./theme";
export type { ExportLayoutConfig } from "./export-layout";
export { DEFAULT_EXPORT_LAYOUT_CONFIG, normalizeExportLayoutConfig } from "./export-layout";
export type { ShortcutId, ShortcutBinding, ShortcutConfig, ShortcutPlatform, ShortcutConflict } from "./shortcuts";
export {
  DEFAULT_SHORTCUTS,
  buildShortcutBindingKey,
  normalizeShortcutBinding,
  getShortcutBindingKey,
  findShortcutConflict,
  findShortcutConflicts
} from "./shortcuts";

export type {
  IpcError,
  IpcResultDTO,
  WorkspaceImportResult,
  RenamedWorkspaceFile,
  SkippedWorkspaceFile,
  WorkspaceFolderInfo
} from "./ipc";
export type { GitHubConfig, GitHubProjectConfigMap, GitHubIssuePushRequest, GitHubIssuePushResult } from "./github";
export type { GitHubMetadata } from "./github-metadata";
export { parseGitHubMetadata, getGitHubIssueNumberForRepository } from "./github-metadata";
export {
  isValidFileNameSegment,
  isValidWorkspaceEntryName,
  isValidWorkspaceFolderName,
  normalizeFileNameSegment,
  numberedFileName
} from "./file-name";
export { MAX_WORKSPACE_DEPTH, IGNORED_WORKSPACE_DIRECTORIES, isIgnoredWorkspaceDirectory } from "./workspace-policy";
export type { GitHubAssetUploadRequest, GitHubAssetUploadResult } from "./github-assets";
export {
  isRelativePath,
  isLocalAbsolutePath,
  resolveResourcePath,
  resolveLocalPath,
  createUrlTransformer,
  localResourceUrl,
  decodeLocalResourceUrl,
  authorizeLocalResourceUrl
} from "./resource-path";

export type {
  MenuLocale,
  MenuShortcutPlatform,
  MenuAction,
  MenuShortcut,
  MenuLabel,
  MenuItemDef,
  ReservedMenuShortcut,
  MenuSeparatorDef,
  MenuEntryDef,
  MenuGroupDef
} from "./menu";
export {
  menuSchema,
  resolveLabel,
  toElectronAccelerator,
  isMenuItem,
  parseMenuShortcutBinding,
  getReservedMenuShortcuts
} from "./menu";
