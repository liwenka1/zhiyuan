/**
 * Config IPC wrapper
 */

import { unwrapIpcResult } from "@/lib/ipc-utils";
import type {
  ExportLayoutConfig,
  GitHubConfig,
  GitHubProjectConfigMap,
  ShortcutBinding,
  ShortcutConfig,
  ShortcutId
} from "@shared";

export const configIpc = {
  getPinnedNotes: async (workspacePath: string) =>
    unwrapIpcResult(await window.api.config.getPinnedNotes(workspacePath)),

  setPinnedNotes: async (workspacePath: string, noteIds: string[]) =>
    unwrapIpcResult(await window.api.config.setPinnedNotes(workspacePath, noteIds)),

  getExportThemeId: async () => unwrapIpcResult(await window.api.config.getExportThemeId()),

  setExportThemeId: async (themeId: string) => unwrapIpcResult(await window.api.config.setExportThemeId(themeId)),

  getExportLayout: async () => unwrapIpcResult(await window.api.config.getExportLayout()),

  setExportLayout: async (patch: Partial<ExportLayoutConfig>) =>
    unwrapIpcResult(await window.api.config.setExportLayout(patch)),

  getShortcuts: async () => unwrapIpcResult(await window.api.config.getShortcuts()),

  setShortcut: async (id: ShortcutId, binding: ShortcutBinding) =>
    unwrapIpcResult(await window.api.config.setShortcut(id, binding)),

  onShortcutsChanged: (callback: (config: ShortcutConfig) => void) => window.api.config.onShortcutsChanged(callback),

  getGitHubProjectConfigs: async (): Promise<{ projectConfigs: GitHubProjectConfigMap; activeProjectKey: string }> =>
    unwrapIpcResult(await window.api.config.getGitHubProjectConfigs()),

  getGitHubConfig: async (projectKey?: string): Promise<GitHubConfig> =>
    unwrapIpcResult(await window.api.config.getGitHubConfig(projectKey)),

  setGitHubConfig: async (config: GitHubConfig, projectKey?: string) =>
    unwrapIpcResult(await window.api.config.setGitHubConfig(config, projectKey)),

  setGitHubActiveProjectKey: async (projectKey: string) =>
    unwrapIpcResult(await window.api.config.setGitHubActiveProjectKey(projectKey)),

  removeGitHubProjectConfig: async (projectKey: string) =>
    unwrapIpcResult(await window.api.config.removeGitHubProjectConfig(projectKey))
};
