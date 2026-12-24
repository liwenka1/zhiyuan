import { readText } from "../file-system/text";
import { isAttachment, isEditableFile, workspaceFileKind } from "@shared/workspace-files";
import { dialog, BrowserWindow } from "electron";
import fs from "fs";
import path from "path";
import { parseGitHubMetadata, type WorkspaceFolderInfo } from "@shared";
import { configManager } from "../config";
import { isIgnoredWorkspaceDirectory, MAX_WORKSPACE_DEPTH } from "./policy";
import { resolveMarkdownOpenTarget } from "./open-target";

const NOTE_READ_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export interface NoteInfo {
  id: string;
  title: string;
  content: string;
  deferred?: { bytes: number };
  fileName: string;
  filePath: string;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
  github?: {
    issueNumber?: number;
    issueUrl?: string;
  };
}

interface CachedNoteData {
  dev: number;
  ino: number;
  mtimeMs: number;
  size: number;
  cacheBytes: number;
  content: string;
  fileName: string;
  createdAt: string;
  updatedAt: string;
  github?: {
    issueNumber?: number;
    issueUrl?: string;
  };
}

const noteContentCache = new Map<string, CachedNoteData>();
const MAX_NOTE_CACHE_ENTRIES = 20_000;
const MAX_NOTE_CACHE_ENTRY_BYTES = 256 * 1024;
const MAX_NOTE_CACHE_BYTES = 64 * 1024 * 1024;
let noteContentCacheBytes = 0;

function removeCachedNote(cacheKey: string): void {
  const cached = noteContentCache.get(cacheKey);
  if (!cached) return;
  noteContentCache.delete(cacheKey);
  noteContentCacheBytes = Math.max(0, noteContentCacheBytes - cached.cacheBytes);
}

function evictNoteCacheIfNeeded(): void {
  while (noteContentCache.size > MAX_NOTE_CACHE_ENTRIES || noteContentCacheBytes > MAX_NOTE_CACHE_BYTES) {
    const oldestKey = noteContentCache.keys().next().value;
    if (!oldestKey) return;
    removeCachedNote(oldestKey);
  }
}

/**
 * 工作区管理器
 *
 * 注意：不再管理全局 workspacePath，
 * 每个窗口的工作区路径由 WindowManager 在内存中管理。
 * dialog 的 parentWindow 由调用方通过参数传入。
 */
export const workspaceManager = {
  /**
   * 选择工作区文件夹
   * @param parentWindow 父窗口，用于显示对话框
   */
  async selectWorkspace(
    parentWindow: BrowserWindow,
    options?: { title?: string; buttonLabel?: string }
  ): Promise<string | null> {
    const result = await dialog.showOpenDialog(parentWindow, {
      properties: ["openDirectory"],
      title: options?.title || "Select Workspace Folder",
      buttonLabel: options?.buttonLabel || "Select"
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const selectedPath = result.filePaths[0];
    // 添加到最近打开列表
    configManager.addRecentWorkspace(selectedPath);
    return selectedPath;
  },

  /**
   * 打开文件对话框，选择 .md 文件
   * 返回选中文件的路径，并将其所在目录作为工作区路径
   * @param parentWindow 父窗口，用于显示对话框
   */
  async openFile(
    parentWindow: BrowserWindow,
    options?: { title?: string; buttonLabel?: string }
  ): Promise<{ filePath: string; workspacePath: string } | null> {
    const result = await dialog.showOpenDialog(parentWindow, {
      properties: ["openFile"],
      title: options?.title || "Open File",
      buttonLabel: options?.buttonLabel || "Open",
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return resolveMarkdownOpenTarget(result.filePaths[0]);
  },

  /**
   * 扫描工作区，按相对路径记录各层目录及笔记
   */
  async scanWorkspace(
    workspacePath: string,
    eagerIds?: ReadonlySet<string>
  ): Promise<{
    folders: WorkspaceFolderInfo[];
    notes: NoteInfo[];
  }> {
    const folders: WorkspaceFolderInfo[] = [];
    const notes: NoteInfo[] = [];

    try {
      const rootStat = await fs.promises.stat(workspacePath);
      if (!rootStat.isDirectory()) {
        throw new Error("Workspace path is not a directory");
      }
      const root = await fs.promises.realpath(workspacePath);
      const collectDirectory = async (
        directoryPath: string,
        folder: WorkspaceFolderInfo | null,
        depth: number
      ): Promise<number | null> => {
        // A selected workspace root can be an alias. Never descend into redirected children.
        const expected = path.join(root, path.relative(workspacePath, directoryPath));
        if ((await fs.promises.realpath(directoryPath)) !== expected) return null;
        const directoryEntries = await fs.promises.readdir(directoryPath, { withFileTypes: true });
        if ((await fs.promises.realpath(directoryPath)) !== expected) return null;
        if (folder && directoryEntries.some((entry) => entry.name === ".rss.json" && entry.isFile())) {
          folder.isRss = true;
        }
        if (folder) folders.push(folder);
        let noteCount = 0;

        const fileEntries = directoryEntries.filter(
          (entry) => !entry.name.startsWith(".") && entry.isFile() && workspaceFileKind(entry.name)
        );
        const loadedNotes = await mapWithConcurrency(fileEntries, NOTE_READ_CONCURRENCY, (entry) =>
          this.loadNote(path.join(directoryPath, entry.name), folder?.id ?? null, workspacePath, root, eagerIds)
        );
        for (const note of loadedNotes) {
          if (note) {
            notes.push(note);
            if (!isAttachment(note.id)) noteCount += 1;
          }
        }

        if (depth >= MAX_WORKSPACE_DEPTH) return noteCount;
        for (const entry of directoryEntries) {
          if (!entry.isDirectory() || isIgnoredWorkspaceDirectory(entry.name)) continue;
          const entryPath = path.join(directoryPath, entry.name);
          const child: WorkspaceFolderInfo = {
            id: folder ? `${folder.id}/${entry.name}` : entry.name,
            name: entry.name,
            path: entryPath,
            noteCount: 0,
            isRss: false
          };
          const count = await collectDirectory(entryPath, child, depth + 1);
          if (count === null) continue;
          child.noteCount = count;
          noteCount += count;
        }

        return noteCount;
      };

      await collectDirectory(workspacePath, null, 0);
      if ((await fs.promises.realpath(workspacePath)) !== root) throw new Error("Workspace changed during scan");

      return { folders, notes };
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  },

  /**
   * 加载单个笔记文件
   */
  async loadNote(
    filePath: string,
    folderId: string | null,
    workspacePath: string,
    root?: string,
    eagerIds?: ReadonlySet<string>
  ): Promise<NoteInfo | null> {
    try {
      const stats = await fs.promises.lstat(filePath);
      if (!stats.isFile()) return null;
      const fileName = path.basename(filePath);
      if (!workspaceFileKind(fileName)) return null;
      const relative = path.relative(workspacePath, filePath);
      if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) return null;
      const expected = path.join(root ?? (await fs.promises.realpath(workspacePath)), relative);
      if ((await fs.promises.realpath(filePath)) !== expected) return null;
      const id = relative.split(path.sep).join("/");
      const attachment = !isEditableFile(fileName);
      if (attachment || (eagerIds && !eagerIds.has(id))) {
        // A deferred body is never a saved empty document. Zero-byte Markdown also has to be opened first.
        return {
          id,
          title: fileName.replace(/\.(?:md|markdown)$/i, ""),
          ...(!attachment && { deferred: { bytes: stats.size } }),
          fileName,
          filePath,
          folderId,
          content: "",
          createdAt: stats.birthtime.toISOString(),
          updatedAt: stats.mtime.toISOString()
        };
      }
      const cacheKey = path.resolve(filePath);
      const cached = noteContentCache.get(cacheKey);
      if (
        cached &&
        cached.dev === stats.dev &&
        cached.ino === stats.ino &&
        cached.mtimeMs === stats.mtimeMs &&
        cached.size === stats.size
      ) {
        // 命中后移到队尾，淘汰时优先清理长期未访问的笔记。
        noteContentCache.delete(cacheKey);
        noteContentCache.set(cacheKey, cached);
        return {
          id,
          title: fileName.replace(/\.(?:md|markdown)$/i, ""),
          content: cached.content,
          fileName: cached.fileName,
          filePath,
          folderId,
          createdAt: cached.createdAt,
          updatedAt: cached.updatedAt,
          github: cached.github
        };
      }

      const handle = await fs.promises.open(
        expected,
        fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
      );
      let content: string;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== stats.dev || opened.ino !== stats.ino) return null;
        try {
          content = await readText(filePath, handle);
        } catch (error) {
          if (workspaceFileKind(fileName) !== "text") throw error;
          return {
            id,
            title: fileName,
            fileName,
            filePath,
            folderId,
            content: "",
            deferred: { bytes: stats.size },
            createdAt: stats.birthtime.toISOString(),
            updatedAt: stats.mtime.toISOString()
          };
        }
      } finally {
        await handle.close();
      }

      // 直接使用文件名作为标题（去掉 .md 后缀）
      const title = fileName.replace(/\.(?:md|markdown)$/i, "");

      const githubMetadata = isAttachment(fileName) ? undefined : parseGitHubMetadata(content);
      removeCachedNote(cacheKey);
      const cacheBytes = Buffer.byteLength(content, "utf8");
      if (cacheBytes <= MAX_NOTE_CACHE_ENTRY_BYTES) {
        noteContentCache.set(cacheKey, {
          dev: stats.dev,
          ino: stats.ino,
          mtimeMs: stats.mtimeMs,
          size: stats.size,
          cacheBytes,
          content,
          fileName,
          createdAt: stats.birthtime.toISOString(),
          updatedAt: stats.mtime.toISOString(),
          github: githubMetadata
        });
        noteContentCacheBytes += cacheBytes;
        evictNoteCacheIfNeeded();
      }
      return {
        id,
        title,
        content,
        fileName,
        filePath,
        folderId,
        createdAt: stats.birthtime.toISOString(),
        updatedAt: stats.mtime.toISOString(),
        github: githubMetadata
      };
    } catch {
      return null;
    }
  },

  /** Read search candidates without adding them to the editor or following redirected children. */
  async readSearchBatch(root: string, ids: string[]): Promise<(string | null)[]> {
    if (!Array.isArray(ids) || ids.length > 256) throw new Error("Invalid batch size");
    const entries = ids.map((id) => {
      if (
        typeof id !== "string" ||
        id.includes("\0") ||
        path.isAbsolute(id) ||
        (path.sep === "\\" && /[\\:]/.test(id))
      ) {
        throw new Error("Invalid note path");
      }
      const segments = id.split("/");
      const name = segments.pop();
      if (
        !name ||
        name.startsWith(".") ||
        !isEditableFile(name) ||
        segments.length > MAX_WORKSPACE_DEPTH ||
        segments.some((segment) => !segment || isIgnoredWorkspaceDirectory(segment))
      ) {
        throw new Error("Invalid search candidate");
      }
      const file = path.join(root, id);
      if (path.relative(root, file).split(path.sep).join("/") !== id) throw new Error("Invalid note path");
      return { file, folderId: segments.join("/") || null };
    });
    return mapWithConcurrency(entries, NOTE_READ_CONCURRENCY, async ({ file, folderId }) => {
      const note = await this.loadNote(file, folderId, root, root);
      return note && !note.deferred ? note.content : null;
    });
  },

  /**
   * 获取最近打开的工作区列表
   */
  getRecentWorkspaces(): string[] {
    return configManager.getRecentWorkspaces();
  }
};
