import Store from "electron-store";
import { safeStorage } from "electron";
import fs from "fs";
import {
  DEFAULT_EXPORT_LAYOUT_CONFIG,
  normalizeExportLayoutConfig,
  type ExportLayoutConfig,
  type ThemeMode,
  type AccentPreference,
  defaultAccent,
  parseAccent,
  type SurfacePreference,
  defaultSurface,
  parseSurface,
  DEFAULT_SHORTCUTS,
  type ShortcutConfig,
  type GitHubConfig,
  type GitHubProjectConfigMap
} from "@shared";

const LEGACY_DEFAULT_GITHUB_PROJECT_KEY = "__default__";
const LEGACY_PIN_LOOKUP_TIMEOUT_MS = 200;
const MAX_PENDING_PIN_LOOKUPS = 2;
const pendingLegacyPinLookups = new Map<string, Promise<string | null>>();

function resolveLegacyPinPath(legacyPath: string): Promise<string | null> | undefined {
  const pending = pendingLegacyPinLookups.get(legacyPath);
  if (pending || pendingLegacyPinLookups.size >= MAX_PENDING_PIN_LOOKUPS) return pending;

  const lookup = new Promise<string | null>((resolve) => {
    const timeout = setTimeout(() => resolve(null), LEGACY_PIN_LOOKUP_TIMEOUT_MS);
    // Keep the slot occupied until the filesystem finishes, even after the caller times out.
    void fs.promises
      .realpath(legacyPath)
      .catch(() => null)
      .then((result) => {
        clearTimeout(timeout);
        pendingLegacyPinLookups.delete(legacyPath);
        resolve(result);
      });
  });
  pendingLegacyPinLookups.set(legacyPath, lookup);
  return lookup;
}

async function findLegacyPinKey(workspacePath: string, legacyPaths: string[]): Promise<string | undefined> {
  if (legacyPaths.length === 0) return undefined;
  let next = 0;
  let stopped = false;
  let timeout: NodeJS.Timeout | undefined;

  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      timeout = setTimeout(() => resolve(undefined), LEGACY_PIN_LOOKUP_TIMEOUT_MS);
      const search = async () => {
        while (!stopped && next < legacyPaths.length) {
          const candidate = legacyPaths[next++];
          if ((await resolveLegacyPinPath(candidate)) === workspacePath) {
            resolve(candidate);
            return;
          }
        }
      };
      void Promise.all([search(), search()]).then(() => resolve(undefined), reject);
    });
  } finally {
    stopped = true;
    clearTimeout(timeout);
  }
}

function isSecureTokenStorageAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

interface AppConfig {
  recentWorkspaces: string[];
  pinnedNotes: Record<string, string[]>;
  autoIgnoreCollaboration: boolean;
  theme: ThemeMode; // 主题模式（light/dark/system）
  accent: AccentPreference;
  surface: SurfacePreference;
  exportThemeId: string; // 导出主题预设 ID
  exportLayout: ExportLayoutConfig; // 导出布局配置
  shortcuts: ShortcutConfig; // 快捷键配置
  github: {
    owner: string;
    repo: string;
    token: string;
  };
  githubProjects: GitHubProjectConfigMap;
  githubActiveProjectKey: string;
  githubDefaultProjectKey?: string;
}

function normalizeGitHubConfig(config?: Partial<GitHubConfig> | null): GitHubConfig {
  return {
    owner: String(config?.owner || "").trim(),
    repo: String(config?.repo || "").trim(),
    token: decryptGitHubToken(String(config?.token || "").trim())
  };
}

function encryptGitHubToken(token: string): string {
  if (!token || token.startsWith("enc:v1:")) return token;
  if (!isSecureTokenStorageAvailable()) {
    throw new Error("Secure GitHub token storage is unavailable on this system");
  }
  try {
    return `enc:v1:${safeStorage.encryptString(token).toString("base64")}`;
  } catch {
    throw new Error("Failed to encrypt GitHub token");
  }
}

function decryptGitHubToken(token: string): string {
  if (!token.startsWith("enc:v1:")) return token;
  try {
    if (!safeStorage.isEncryptionAvailable()) return "";
    return safeStorage.decryptString(Buffer.from(token.slice("enc:v1:".length), "base64"));
  } catch {
    return "";
  }
}

function serializeGitHubConfig(config: GitHubConfig): GitHubConfig {
  return { ...config, token: encryptGitHubToken(config.token) };
}

function hasGitHubConfig(config: GitHubConfig): boolean {
  return Boolean(config.owner || config.repo || config.token);
}

// 创建配置存储实例
const store = new Store<AppConfig>({
  defaults: {
    recentWorkspaces: [],
    pinnedNotes: {},
    autoIgnoreCollaboration: true,
    theme: "system", // 默认跟随系统
    accent: defaultAccent,
    surface: defaultSurface,
    exportThemeId: "default", // 默认导出主题
    exportLayout: DEFAULT_EXPORT_LAYOUT_CONFIG, // 默认导出布局
    shortcuts: DEFAULT_SHORTCUTS,
    github: {
      owner: "",
      repo: "",
      token: ""
    },
    githubProjects: {},
    githubActiveProjectKey: ""
  }
});

/**
 * 配置管理器
 *
 * 注意：workspacePath 不再持久化到配置中。
 * 每个窗口的工作区路径由 WindowManager 在内存中管理。
 */
export const configManager = {
  getAutoIgnoreCollaboration(): boolean {
    return store.get("autoIgnoreCollaboration") === true;
  },
  setAutoIgnoreCollaboration(enabled: boolean): void {
    store.set("autoIgnoreCollaboration", enabled);
  },

  /**
   * 获取最近打开的工作区列表
   */
  getRecentWorkspaces(): string[] {
    const recent = store.get("recentWorkspaces");
    const valid = recent.filter((workspacePath) => {
      try {
        return fs.statSync(workspacePath).isDirectory();
      } catch {
        return false;
      }
    });
    if (valid.length !== recent.length) {
      store.set("recentWorkspaces", valid);
    }
    return valid;
  },

  /**
   * 添加到最近打开列表
   */
  addRecentWorkspace(path: string): void {
    const recent = store.get("recentWorkspaces");
    // 移除重复项
    const filtered = recent.filter((p) => p !== path);
    // 添加到开头，最多保留 10 个
    const updated = [path, ...filtered].slice(0, 10);
    store.set("recentWorkspaces", updated);
  },

  /**
   * 清空配置
   */
  clear(): void {
    store.clear();
  },

  /**
   * 获取工作区的置顶笔记列表
   */
  async getPinnedNotes(workspacePath: string): Promise<string[]> {
    const pinnedNotes = store.get("pinnedNotes");
    if (Object.hasOwn(pinnedNotes, workspacePath)) return pinnedNotes[workspacePath];

    // Older versions could save pins under another spelling or a symlink to this workspace.
    const legacyPath = await findLegacyPinKey(workspacePath, Object.keys(pinnedNotes));
    const current = store.get("pinnedNotes");
    return current[workspacePath] ?? (legacyPath === undefined ? [] : (current[legacyPath] ?? []));
  },

  /**
   * 设置工作区的置顶笔记列表
   */
  setPinnedNotes(workspacePath: string, noteIds: string[]): void {
    const pinnedNotes = store.get("pinnedNotes");
    pinnedNotes[workspacePath] = noteIds;
    store.set("pinnedNotes", pinnedNotes);
  },

  /**
   * 获取用户设置的主题偏好
   * @returns ThemeMode
   */
  getTheme(): ThemeMode {
    const theme = store.get("theme");
    // 校验值是否合法，防止配置文件损坏或被手动修改为非法值
    const validThemes: ThemeMode[] = ["light", "dark", "system"];
    if (theme && validThemes.includes(theme)) {
      return theme;
    }
    return "system";
  },

  /**
   * 设置用户主题偏好
   * @param theme ThemeMode
   */
  setTheme(theme: ThemeMode): void {
    store.set("theme", theme);
  },

  getAccent(): AccentPreference {
    return parseAccent(store.get("accent")) ?? defaultAccent;
  },

  setAccent(value: AccentPreference): void {
    const accent = parseAccent(value);
    if (!accent) throw new Error("Invalid accent");
    store.set("accent", accent);
  },

  getSurface(): SurfacePreference {
    return parseSurface(store.get("surface")) ?? defaultSurface;
  },

  setSurface(value: SurfacePreference): void {
    const surface = parseSurface(value);
    if (!surface) throw new Error("Invalid surface");
    store.set("surface", surface);
  },

  /**
   * 获取导出主题预设 ID
   */
  getExportThemeId(): string {
    return store.get("exportThemeId");
  },

  /**
   * 设置导出主题预设 ID
   */
  setExportThemeId(themeId: string): void {
    store.set("exportThemeId", themeId);
  },

  /**
   * 获取导出布局配置
   */
  getExportLayout(): ExportLayoutConfig {
    return normalizeExportLayoutConfig(store.get("exportLayout"));
  },

  /**
   * 设置导出布局配置（支持部分更新）
   */
  setExportLayout(patch: Partial<ExportLayoutConfig>): void {
    const current = normalizeExportLayoutConfig(store.get("exportLayout"));
    const next = normalizeExportLayoutConfig({ ...current, ...patch });
    store.set("exportLayout", next);
  },

  /**
   * 获取快捷键配置
   */
  getShortcuts(): ShortcutConfig {
    const saved = store.get("shortcuts");
    return { ...DEFAULT_SHORTCUTS, ...saved };
  },

  /**
   * 设置快捷键配置（全量覆盖）
   */
  setShortcuts(next: ShortcutConfig): void {
    store.set("shortcuts", next);
  },

  /**
   * 获取 GitHub 配置
   */
  getGitHubProjectConfigs(): GitHubProjectConfigMap {
    const saved = store.get("githubProjects") || {};
    const normalized: GitHubProjectConfigMap = {};
    let needsTokenMigration = false;
    for (const [projectKey, config] of Object.entries(saved)) {
      const next = normalizeGitHubConfig(config);
      if (next.token && !String(config?.token || "").startsWith("enc:v1:")) {
        if (isSecureTokenStorageAvailable()) {
          needsTokenMigration = true;
        } else {
          next.token = "";
          needsTokenMigration = true;
        }
      }
      normalized[projectKey] = next;
    }

    if (needsTokenMigration) {
      const persisted: GitHubProjectConfigMap = {};
      for (const [projectKey, config] of Object.entries(normalized)) {
        persisted[projectKey] = serializeGitHubConfig(config);
      }
      store.set("githubProjects", persisted);
      if (!isSecureTokenStorageAvailable()) store.set("github", { owner: "", repo: "", token: "" });
    }

    if (Object.keys(normalized).length > 0) {
      return normalized;
    }

    // 兼容旧版本：单个 github 配置自动迁移到一个真实的项目键
    const legacy = normalizeGitHubConfig(store.get("github"));
    if (!isSecureTokenStorageAvailable() && legacy.token) {
      legacy.token = "";
      store.set("github", { owner: legacy.owner, repo: legacy.repo, token: "" });
    }
    if (hasGitHubConfig(legacy)) {
      const migrated: GitHubProjectConfigMap = {
        [LEGACY_DEFAULT_GITHUB_PROJECT_KEY]: serializeGitHubConfig(legacy)
      };
      store.set("githubProjects", migrated);
      store.set("github", {
        owner: legacy.owner,
        repo: legacy.repo,
        token: encryptGitHubToken(legacy.token)
      });
      if (!String(store.get("githubActiveProjectKey") || "").trim()) {
        store.set("githubActiveProjectKey", LEGACY_DEFAULT_GITHUB_PROJECT_KEY);
      }
      // 内存中的配置保持解密状态；只有写入 electron-store 时才使用密文。
      return { [LEGACY_DEFAULT_GITHUB_PROJECT_KEY]: legacy };
    }

    return {};
  },

  getPublicGitHubProjectConfigs(): GitHubProjectConfigMap {
    const configs = this.getGitHubProjectConfigs();
    const publicConfigs: GitHubProjectConfigMap = {};
    for (const [key, config] of Object.entries(configs)) {
      publicConfigs[key] = { owner: config.owner, repo: config.repo, token: "" };
    }
    return publicConfigs;
  },

  /**
   * 获取 GitHub 当前选中的项目键
   */
  getGitHubActiveProjectKey(): string {
    const projectConfigs = this.getGitHubProjectConfigs();
    const activeKey = String(store.get("githubActiveProjectKey") || "").trim();
    if (activeKey && projectConfigs[activeKey]) {
      return activeKey;
    }

    const legacyDefaultKey = String(store.get("githubDefaultProjectKey") || "").trim();
    if (legacyDefaultKey && projectConfigs[legacyDefaultKey]) {
      store.set("githubActiveProjectKey", legacyDefaultKey);
      return legacyDefaultKey;
    }

    const firstKey = Object.keys(projectConfigs)[0] || "";
    if (firstKey) {
      store.set("githubActiveProjectKey", firstKey);
    }
    return firstKey;
  },

  /**
   * 设置 GitHub 当前选中的项目键
   */
  setGitHubActiveProjectKey(projectKey: string): void {
    const normalizedKey = String(projectKey || "").trim();
    store.set("githubActiveProjectKey", normalizedKey);
  },

  /**
   * 获取 GitHub 配置
   */
  getGitHubConfig(projectKey?: string): GitHubConfig {
    const allConfigs = this.getGitHubProjectConfigs();
    const targetKey = String(projectKey || "").trim();
    if (targetKey && allConfigs[targetKey]) {
      return allConfigs[targetKey];
    }

    const activeKey = this.getGitHubActiveProjectKey();
    return (activeKey && allConfigs[activeKey]) || { owner: "", repo: "", token: "" };
  },

  findGitHubConfig(owner: string, repo: string): GitHubConfig {
    const normalizedOwner = String(owner || "").trim();
    const normalizedRepo = String(repo || "").trim();
    const configs = this.getGitHubProjectConfigs();
    const match = Object.values(configs).find(
      (config) => config.owner === normalizedOwner && config.repo === normalizedRepo && Boolean(config.token)
    );
    return match ?? { owner: normalizedOwner, repo: normalizedRepo, token: "" };
  },

  /**
   * 设置 GitHub 配置
   */
  setGitHubConfig(config: GitHubConfig, projectKey?: string): void {
    const allConfigs = this.getGitHubProjectConfigs();
    const targetKey = String(projectKey || "").trim() || this.getGitHubActiveProjectKey();
    if (!targetKey) {
      throw new Error("No GitHub config selected");
    }
    const nextConfig = normalizeGitHubConfig(config);
    if (!nextConfig.token && allConfigs[targetKey]?.token) {
      nextConfig.token = allConfigs[targetKey].token;
    }
    allConfigs[targetKey] = nextConfig;

    const persistedConfigs: GitHubProjectConfigMap = {};
    for (const [key, value] of Object.entries(allConfigs)) {
      persistedConfigs[key] = serializeGitHubConfig(value);
    }
    store.set("githubProjects", persistedConfigs);
    store.set("githubActiveProjectKey", targetKey);
    store.set("github", {
      owner: nextConfig.owner,
      repo: nextConfig.repo,
      token: encryptGitHubToken(nextConfig.token)
    });
  },

  /**
   * 删除指定项目的 GitHub 配置
   */
  removeGitHubProjectConfig(projectKey: string): void {
    const targetKey = String(projectKey || "").trim();
    if (!targetKey) return;
    const allConfigs = this.getGitHubProjectConfigs();
    if (!(targetKey in allConfigs)) return;
    const activeKey = this.getGitHubActiveProjectKey();

    delete allConfigs[targetKey];
    const persistedConfigs: GitHubProjectConfigMap = {};
    for (const [key, value] of Object.entries(allConfigs)) {
      persistedConfigs[key] = serializeGitHubConfig(value);
    }
    const nextActiveKey = activeKey && allConfigs[activeKey] ? activeKey : Object.keys(allConfigs)[0] || "";
    const fallback = nextActiveKey ? allConfigs[nextActiveKey] : undefined;
    // 一次性同步兼容配置，避免删除最后一个项目后从旧 github 配置重新迁移已删除的凭据。
    store.set({
      githubProjects: persistedConfigs,
      githubActiveProjectKey: nextActiveKey,
      github: {
        owner: fallback?.owner || "",
        repo: fallback?.repo || "",
        token: encryptGitHubToken(fallback?.token || "")
      }
    });
  }
};
