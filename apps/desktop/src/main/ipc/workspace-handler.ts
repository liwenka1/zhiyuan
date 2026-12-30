import { checkText } from "../file-system/text";
import { isAttachment, isEditableFile, isReadOnlyFile, workspaceFileKind } from "@shared/workspace-files";
import { shell, BrowserWindow, app, dialog } from "electron";
import { handleAppIpc } from "../security/app-ipc";
import fs from "fs";
import path from "path";
import { openWith } from "../workspace/open-with";
import { workspaceManager } from "../workspace";
import { FileContentConflictError, fileSystem } from "../file-system";
import { writeExistingFile } from "../file-system/guarded-write";
import { writeStagedFile } from "../file-system/staged-output";
import { fileWatcherManager } from "../file-watcher";
import { windowManager } from "../window-manager";
import { configManager } from "../config";
import { isSafeUrl, getRejectedProtocol } from "../security/url-validator";
import { validatePathInWorkspace } from "../security/path-validator";
import { getCallerWorkspace, getCallerWorkspaceScope } from "../security/window-context";
import { isExternalNoteFile, resolveLocalRegularFile } from "../security/local-file";
import { wrapIpcHandler, wrapIpcHandlerWithEvent, ipcOk, ipcErr } from "./ipc-result";
import {
  normalizeExportLayoutConfig,
  findShortcutConflicts,
  getReservedMenuShortcuts,
  getShortcutBindingKey,
  type ExportLayoutConfig,
  type IpcResultDTO,
  type WorkspaceImportResult,
  type ShortcutBinding,
  type ShortcutConfig,
  type ShortcutId,
  DEFAULT_SHORTCUTS,
  type GitHubConfig,
  type GitHubProjectConfigMap,
  isValidFileNameSegment
} from "@shared";
import { isIgnoredWorkspaceDirectory, MAX_WORKSPACE_DEPTH } from "../workspace/policy";
import { hasExactEntryPath } from "../workspace/exact-entry-path";
import { registerGitHandlers } from "../git/handlers";
import { registerCollaborationHandlers } from "../collaboration/handlers";
import { registerWatcherHandlers } from "./watcher-handler";
import { publicationLeases } from "../github/publication-leases";
import { findOpenTargetWindow, focusAndSendExternalOpen } from "../external-open";
import { resolveMarkdownOpenTarget, type MarkdownOpenTarget } from "../workspace/open-target";
import { importDroppedFiles } from "../workspace/import-files";

const pendingWorkspaceScans = new Map<number, symbol>();

function cancelWorkspaceScan(windowId: number): void {
  pendingWorkspaceScans.delete(windowId);
}

/**
 * 校验文件路径是否在当前窗口的工作区内
 * 通过 event.sender 获取窗口绑定的工作区路径
 */
function assertPathInWorkspace(event: Electron.IpcMainInvokeEvent, filePath: string, operation: string): string {
  const entry = windowManager.getEntryByWebContents(event.sender);
  const workspacePath = entry?.workspacePath;
  if (!workspacePath) {
    throw new Error("No workspace selected");
  }

  const validation = validatePathInWorkspace(
    { workspacePath, scannedWorkspacePath: entry.scannedWorkspacePath },
    filePath
  );
  if (!validation.isValid) {
    if (validation.code === "ENOTDIR") {
      throw Object.assign(new Error("The note's parent path is no longer a directory"), { code: validation.code });
    }
    throw new Error(`Access denied (${operation}): path is outside workspace`);
  }
  return validation.normalizedPath;
}

// Only the workspace root may be an alias. A replaced subfolder must never redirect a stale list action.
function assertWorkspaceLocation(event: Electron.IpcMainInvokeEvent, requested: string, resolved: string): string {
  const { workspacePath, scannedWorkspacePath } = getCallerWorkspaceScope(event);
  const relative = path.relative(workspacePath, resolved);
  if (
    path.relative(workspacePath, requested) !== relative &&
    (!scannedWorkspacePath || path.relative(scannedWorkspacePath, requested) !== relative)
  ) {
    throw new Error("Workspace entry was redirected");
  }
  return relative;
}

function getEntryInWorkspaceParent(event: Electron.IpcMainInvokeEvent, filePath: string, operation: string): string {
  if (!path.isAbsolute(filePath) || filePath.includes("\0")) throw new Error("Invalid file path");
  const absolutePath = path.resolve(filePath);
  const parent = assertPathInWorkspace(event, path.dirname(absolutePath), operation);
  // Keep the requested final name, including casing on a case-only rename.
  return path.join(parent, path.basename(absolutePath));
}

function getWorkspaceEntryPath(event: Electron.IpcMainInvokeEvent, filePath: string, operation: string): string {
  assertPathInWorkspace(event, filePath, operation);
  const entry = getEntryInWorkspaceParent(event, filePath, operation);
  assertWorkspaceLocation(event, filePath, entry);
  return entry;
}

function assertFileExtension(source: string, destination: string): void {
  if (!workspaceFileKind(source) || path.extname(source).toLowerCase() !== path.extname(destination).toLowerCase()) {
    throw new Error("Workspace file operations must preserve the file extension");
  }
}

function assertIndexedDirectory(relative: string): void {
  const segments = relative.split(path.sep).filter(Boolean);
  if (segments.length > MAX_WORKSPACE_DEPTH || segments.some(isIgnoredWorkspaceDirectory)) {
    throw new Error("The directory is not indexed by the workspace");
  }
}

function assertWorkspaceAvailable(event: Electron.IpcMainInvokeEvent): void {
  if (!fs.statSync(getCallerWorkspace(event)).isDirectory()) {
    throw Object.assign(new Error("The workspace directory is no longer available"), { code: "ENOTDIR" });
  }
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR";
}

function getCallerWorkspaceRoot(event: Electron.IpcMainInvokeEvent): string {
  const workspacePath = getCallerWorkspace(event);
  return validatePathInWorkspace(workspacePath, workspacePath).normalizedPath;
}

function getWorkspaceRelativePath(event: Electron.IpcMainInvokeEvent, targetPath: string, operation: string): string {
  return path.relative(getCallerWorkspaceRoot(event), assertPathInWorkspace(event, targetPath, operation));
}

function assertNotWorkspaceRoot(event: Electron.IpcMainInvokeEvent, targetPath: string, operation: string): void {
  if (getWorkspaceRelativePath(event, targetPath, operation) === "") {
    throw new Error(`Access denied (${operation}): workspace root cannot be modified`);
  }
}

function assertWorkspaceFolderPath(
  event: Electron.IpcMainInvokeEvent,
  folderPath: string,
  operation: string,
  allowMissing = false
): string {
  const relativePath = getWorkspaceRelativePath(event, folderPath, operation);
  const segments = relativePath.split(path.sep).filter(Boolean);
  if (
    segments.length === 0 ||
    segments.length > MAX_WORKSPACE_DEPTH ||
    segments.some((segment) => !isValidFileNameSegment(segment))
  ) {
    throw new Error(`Access denied (${operation}): only valid workspace folders are allowed`);
  }
  if (segments.some((segment) => isIgnoredWorkspaceDirectory(segment))) {
    throw new Error(`Access denied (${operation}): generated or hidden folders are not allowed`);
  }
  const authorizedPath = getWorkspaceEntryPath(event, folderPath, operation);
  if (!allowMissing) {
    const stat = fs.lstatSync(authorizedPath);
    if (!stat.isDirectory()) throw new Error(`Access denied (${operation}): target is not a directory`);
  }
  return authorizedPath;
}

function assertRegularFilePath(filePath: string, operation: string): void {
  const stat = fs.lstatSync(filePath);
  if (stat.isDirectory()) throw Object.assign(new Error("Target is a directory"), { code: "EISDIR" });
  if (!stat.isFile()) throw new Error(`Access denied (${operation}): target is not a regular file`);
}

/**
 * 从 event 获取调用窗口的 BrowserWindow 实例，找不到则抛出错误
 */
function getCallerWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    throw new Error("Cannot resolve caller window");
  }
  return win;
}

function routeMarkdownOpen(win: BrowserWindow, target: MarkdownOpenTarget): MarkdownOpenTarget | null {
  const existing = findOpenTargetWindow(target);
  const workspacePath = existing?.payload.workspacePath ?? target.workspacePath;
  configManager.addRecentWorkspace(workspacePath);
  if (existing && existing.window.id !== win.id) {
    focusAndSendExternalOpen(existing.window, existing.payload);
    return null;
  }
  return { workspacePath, filePath: existing?.payload.filePath ?? target.filePath };
}

function isApprovedWorkspacePath(workspacePath: string): boolean {
  const normalize = (candidate: string) => {
    try {
      return fs.realpathSync.native(candidate);
    } catch {
      return path.resolve(candidate);
    }
  };
  const normalized = normalize(workspacePath);
  if (configManager.getRecentWorkspaces().some((recent) => normalize(recent) === normalized)) {
    return true;
  }
  return windowManager
    .getAllEntries()
    .some((entry) => entry.workspacePath && normalize(entry.workspacePath) === normalized);
}

/**
 * 注册工作区和文件系统相关的 IPC 处理器
 */
export function registerWorkspaceHandlers(): void {
  const observePrivacy = registerGitHandlers();
  // 选择工作区
  handleAppIpc(
    "workspace:select",
    wrapIpcHandlerWithEvent(async (event, options?: { title?: string; buttonLabel?: string }) => {
      const win = getCallerWindow(event);
      const workspacePath = await workspaceManager.selectWorkspace(win, options);
      if (workspacePath) {
        // 如果其他窗口已打开该工作区，聚焦过去，当前窗口不变
        if (windowManager.focusExistingWindow(workspacePath, win.id)) {
          return null;
        }
      }
      return workspacePath;
    }, "WORKSPACE_SELECT_FAILED")
  );

  // 获取当前窗口的工作区
  handleAppIpc("workspace:getCurrent", (event): IpcResultDTO<string | null> => {
    try {
      const entry = windowManager.getEntryByWebContents(event.sender);
      return ipcOk(entry?.workspacePath ?? null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "WORKSPACE_GET_CURRENT_FAILED");
    }
  });

  handleAppIpc(
    "workspace:begin-switch",
    wrapIpcHandlerWithEvent(async (event, workspacePath: string | null) => {
      windowManager.beginWorkspaceSwitch(getCallerWindow(event).id, workspacePath);
    }, "WORKSPACE_SWITCH_FAILED")
  );

  // 扫描工作区
  handleAppIpc(
    "workspace:scan",
    wrapIpcHandlerWithEvent(async (event, workspacePath: string, eagerIds: string[] = []) => {
      if (!Array.isArray(eagerIds) || eagerIds.some((id) => typeof id !== "string"))
        throw new Error("Invalid note list");
      const win = getCallerWindow(event);
      if (typeof workspacePath !== "string" || !workspacePath.trim()) {
        throw new Error("Invalid workspace path");
      }
      if (!isApprovedWorkspacePath(workspacePath)) {
        throw new Error("Workspace path was not selected by the application");
      }
      windowManager.beginWorkspaceSwitch(win.id, workspacePath);
      cancelWorkspaceScan(win.id);
      // 如果其他窗口已打开该工作区，聚焦过去，当前窗口返回 null
      if (windowManager.focusExistingWindow(workspacePath, win.id)) {
        return null;
      }
      const scanToken = Symbol("workspace-scan");
      pendingWorkspaceScans.set(win.id, scanToken);
      try {
        const data = await workspaceManager.scanWorkspace(workspacePath, new Set(eagerIds));
        if (pendingWorkspaceScans.get(win.id) !== scanToken || win.isDestroyed()) return null;
        // 只有扫描成功后才绑定工作区并启动文件监听。
        windowManager.setWorkspacePath(win.id, workspacePath);
        fileWatcherManager.startWatching(workspacePath, win.id);
        observePrivacy(event);
        return data;
      } finally {
        if (pendingWorkspaceScans.get(win.id) === scanToken) {
          pendingWorkspaceScans.delete(win.id);
        }
      }
    }, "WORKSPACE_SCAN_FAILED")
  );

  handleAppIpc(
    "workspace:read-search-batch",
    wrapIpcHandlerWithEvent(async (event, expectedRoot: string, ids: string[]) => {
      const scope = getCallerWorkspaceScope(event);
      if ((scope.scannedWorkspacePath ?? scope.workspacePath) !== expectedRoot) throw new Error("Workspace changed");
      const contents = await workspaceManager.readSearchBatch(scope.workspacePath, ids);
      const current = getCallerWorkspaceScope(event);
      if (current.workspaceRevision !== scope.workspaceRevision || current.workspacePath !== scope.workspacePath) {
        throw new Error("Workspace changed");
      }
      return contents;
    }, "SEARCH_READ_FAILED")
  );

  // 欢迎页拖入 Markdown 时，文件夹尚未进入“最近工作区”，先由主进程验证并批准该目录。
  handleAppIpc(
    "workspace:approveDroppedFile",
    wrapIpcHandlerWithEvent(async (event, filePath: string) => {
      if (typeof filePath !== "string" || !path.isAbsolute(filePath)) throw new Error("Invalid dropped file path");
      return routeMarkdownOpen(getCallerWindow(event), resolveMarkdownOpenTarget(filePath));
    }, "WORKSPACE_APPROVE_DROPPED_FILE_FAILED")
  );

  registerWatcherHandlers();
  registerCollaborationHandlers(getWorkspaceEntryPath);

  // 打开文件
  handleAppIpc(
    "workspace:openFile",
    wrapIpcHandlerWithEvent(async (event, options?: { title?: string; buttonLabel?: string }) => {
      const win = getCallerWindow(event);
      const result = await workspaceManager.openFile(win, options);
      return result ? routeMarkdownOpen(win, result) : null;
    }, "WORKSPACE_OPEN_FILE_FAILED")
  );

  // 获取最近打开的工作区
  handleAppIpc("workspace:getRecent", (): IpcResultDTO<string[]> => {
    try {
      return ipcOk(workspaceManager.getRecentWorkspaces());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "WORKSPACE_GET_RECENT_FAILED");
    }
  });

  // 沿用原有拖拽通道，导入工作区文件和目录。
  handleAppIpc(
    "workspace:importMarkdownFiles",
    wrapIpcHandlerWithEvent(async (event, sourcePaths: string[], targetDir: string): Promise<WorkspaceImportResult> => {
      const authorizedTargetDir = assertPathInWorkspace(event, targetDir, "workspace:importMarkdownFiles (targetDir)");
      assertIndexedDirectory(assertWorkspaceLocation(event, targetDir, authorizedTargetDir));
      if (!Array.isArray(sourcePaths)) {
        throw new Error("Invalid sourcePaths");
      }

      const workspaceScope = getCallerWorkspaceScope(event);
      const workspaceRoot = getCallerWorkspaceRoot(event);
      const assertWorkspaceCurrent = () => {
        const current = getCallerWorkspaceScope(event);
        if (
          current.workspaceRevision !== workspaceScope.workspaceRevision ||
          current.workspacePath !== workspaceScope.workspacePath
        ) {
          throw new Error("The workspace changed while importing files");
        }
      };

      if (!(await fs.promises.stat(authorizedTargetDir)).isDirectory()) {
        throw new Error("The import destination is not a directory");
      }
      const verifyTarget = (target: string) => {
        assertWorkspaceCurrent();
        if (assertPathInWorkspace(event, target, "workspace:importMarkdownFiles (candidate)") !== target) {
          throw new Error("The import destination changed");
        }
      };

      return importDroppedFiles(sourcePaths, {
        root: workspaceRoot,
        scope: workspaceScope,
        dir: authorizedTargetDir,
        displayDir: targetDir,
        verify: verifyTarget
      });
    }, "WORKSPACE_IMPORT_MARKDOWN_FILES_FAILED")
  );

  // 从应用拖出文件到系统（Copy-out）
  handleAppIpc(
    "workspace:startDragOut",
    wrapIpcHandlerWithEvent(async (event, input: string | string[]) => {
      const paths = Array.isArray(input) ? input : [input];
      if (!paths.length) throw new Error("No files to drag out");
      const validate = (filePath: string) => {
        const target = getWorkspaceEntryPath(event, filePath, "workspace:startDragOut");
        if (!workspaceFileKind(target) || path.basename(target).startsWith(".")) throw new Error("Unsupported file");
        assertIndexedDirectory(path.relative(getCallerWorkspace(event), path.dirname(target)));
        assertRegularFilePath(target, "workspace:startDragOut");
        return target;
      };
      const primary = validate(paths[0]);
      const icon = await app.getFileIcon(primary, { size: "normal" });
      const files = paths.map(validate);
      event.sender.startDrag({ file: files[0], ...(files.length > 1 ? { files } : {}), icon });
    }, "WORKSPACE_START_DRAG_OUT_FAILED")
  );

  handleAppIpc(
    "file:canRead",
    wrapIpcHandlerWithEvent(async (event, filePath: string) => {
      const resolved = assertPathInWorkspace(event, filePath, "file:canRead");
      const entryPath = getEntryInWorkspaceParent(event, filePath, "file:canRead");
      const { workspacePath, scannedWorkspacePath } = getCallerWorkspaceScope(event);
      // A redirected folder can lead to a readable file with a different scanned note ID.
      const requestedId = path.relative(scannedWorkspacePath ?? workspacePath, filePath);
      if (path.relative(workspacePath, entryPath) !== requestedId) return false;
      try {
        assertRegularFilePath(entryPath, "file:canRead");
        await fs.promises.access(entryPath, fs.constants.R_OK);
        // A burst of attachment events must not enumerate the entire parent once per file.
        // Keep the exact directory-entry check for opening a Markdown import receipt.
        if (isAttachment(entryPath)) return resolved === entryPath;
        return await hasExactEntryPath(workspacePath, requestedId.split(path.sep).join("/"), false);
      } catch {
        return false;
      }
    }, "FILE_READ_CHECK_FAILED")
  );

  // Preview bytes never pass through the text APIs or become an editable save baseline.
  handleAppIpc(
    "file:readPreview",
    wrapIpcHandlerWithEvent(async (event, filePath: string) => {
      const { workspaceRevision } = getCallerWorkspaceScope(event);
      const file = getWorkspaceEntryPath(event, filePath, "file:readPreview");
      if (workspaceFileKind(file) !== "document") throw new Error("Unsupported preview");
      const before = fs.lstatSync(file);
      if (!before.isFile()) throw new Error("Invalid document");
      if (before.size > 64 * 1024 * 1024) throw new Error("Preview file too large");
      const handle = await fs.promises.open(
        file,
        fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
      );
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
          throw new Error("File changed");
        const data = new Uint8Array(opened.size);
        let offset = 0;
        while (offset < data.length) {
          const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
          if (!bytesRead) throw new Error("File changed");
          offset += bytesRead;
        }
        if (
          getCallerWorkspaceScope(event).workspaceRevision !== workspaceRevision ||
          getWorkspaceEntryPath(event, filePath, "file:readPreview") !== file
        )
          throw new Error("Workspace changed");
        return data;
      } finally {
        await handle.close();
      }
    }, "FILE_PREVIEW_FAILED")
  );

  // 读取文件（校验路径在工作区内）
  handleAppIpc("file:read", async (event, filePath: string) => {
    try {
      assertWorkspaceAvailable(event);
      const authorizedPath = getWorkspaceEntryPath(event, filePath, "file:read");
      assertRegularFilePath(authorizedPath, "file:read");
      if (!isEditableFile(authorizedPath)) throw new Error("Only supported text files can be read as text");
      return ipcOk(await fileSystem.readFile(authorizedPath));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, isMissingFileError(error) ? "FILE_NOT_FOUND" : "FILE_READ_FAILED", error);
    }
  });

  // 写入文件（校验路径在工作区内）
  handleAppIpc("file:write", async (event, filePath: string, content: string, expectedContent?: string) => {
    try {
      if (typeof content !== "string" || (expectedContent !== undefined && typeof expectedContent !== "string")) {
        throw new Error("Invalid file content");
      }
      assertWorkspaceAvailable(event);
      assertNotWorkspaceRoot(event, filePath, "file:write");
      const authorizedPath = getWorkspaceEntryPath(event, filePath, "file:write");
      assertRegularFilePath(authorizedPath, "file:write");
      if (!isEditableFile(authorizedPath)) throw new Error("Only supported text files can be edited");
      checkText(authorizedPath, content);
      return ipcOk(await writeExistingFile(authorizedPath, content, expectedContent));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof FileContentConflictError) return ipcErr(message, "FILE_CONTENT_CONFLICT", error);
      if (isMissingFileError(error)) return ipcErr(message, "FILE_NOT_FOUND", error);
      return ipcErr(message, "FILE_WRITE_FAILED", error);
    }
  });

  // 创建文件（校验路径在工作区内）
  handleAppIpc(
    "file:create",
    wrapIpcHandlerWithEvent(async (event, filePath: string, content: string) => {
      const authorizedPath = getWorkspaceEntryPath(event, filePath, "file:create");
      if (!isEditableFile(authorizedPath)) throw new Error("Only supported text files can be created");
      checkText(authorizedPath, content);
      return await fileSystem.createFile(authorizedPath, content);
    }, "FILE_CREATE_FAILED")
  );

  handleAppIpc(
    "file:saveDraftAs",
    wrapIpcHandlerWithEvent(
      async (
        event,
        suggestedName: string,
        content: string,
        title: string,
        existingFileMessage = "This file already exists. Choose a new name for the recovered draft."
      ) => {
        if (
          typeof suggestedName !== "string" ||
          typeof content !== "string" ||
          typeof title !== "string" ||
          typeof existingFileMessage !== "string"
        ) {
          throw new Error("Invalid draft");
        }
        const fileName = isValidFileNameSegment(suggestedName) ? suggestedName : "Recovered draft.md";
        const window = getCallerWindow(event);
        let defaultPath = path.join(app.getPath("documents"), fileName);
        for (;;) {
          const result = await dialog.showSaveDialog(window, {
            title,
            defaultPath,
            filters: [
              { name: "Text", extensions: [isEditableFile(fileName) ? path.extname(fileName).slice(1) : "md"] }
            ],
            properties: ["createDirectory"]
          });
          if (result.canceled || !result.filePath) return false;
          try {
            await writeStagedFile(result.filePath, content);
            return true;
          } catch (error) {
            if ((error as NodeJS.ErrnoException | null)?.code !== "EEXIST") throw error;
            await dialog.showMessageBox(window, { type: "info", title, message: existingFileMessage });
            defaultPath = path.join(path.dirname(result.filePath), fileName);
          }
        }
      },
      "FILE_SAVE_DRAFT_FAILED"
    )
  );

  // 删除文件（校验路径在工作区内）
  handleAppIpc(
    "file:delete",
    wrapIpcHandlerWithEvent(async (event, filePath: string) => {
      assertNotWorkspaceRoot(event, filePath, "file:delete");
      const authorizedPath = getWorkspaceEntryPath(event, filePath, "file:delete");
      assertRegularFilePath(authorizedPath, "file:delete");
      const sourcePath = fs.realpathSync.native(authorizedPath);
      const finishChange = publicationLeases.beginPathChange(sourcePath);
      try {
        const result = await fileSystem.deleteFile(authorizedPath);
        publicationLeases.completePathChange(sourcePath);
        return result;
      } finally {
        finishChange();
      }
    }, "FILE_DELETE_FAILED")
  );

  // 重命名文件（校验源路径和目标路径都在工作区内）
  handleAppIpc(
    "file:rename",
    wrapIpcHandlerWithEvent(async (event, oldPath: string, newPath: string) => {
      assertNotWorkspaceRoot(event, oldPath, "file:rename (source)");
      assertNotWorkspaceRoot(event, newPath, "file:rename (dest)");
      oldPath = getWorkspaceEntryPath(event, oldPath, "file:rename (source)");
      newPath = getWorkspaceEntryPath(event, newPath, "file:rename (dest)");
      assertRegularFilePath(oldPath, "file:rename (source)");
      assertFileExtension(oldPath, newPath);
      const sourcePath = fs.realpathSync.native(oldPath);
      const finishChange = publicationLeases.beginPathChange(sourcePath);
      try {
        const result = await fileSystem.renameFile(oldPath, newPath, () => {
          if (
            getWorkspaceEntryPath(event, oldPath, "file:rename (source)") !== oldPath ||
            getWorkspaceEntryPath(event, newPath, "file:rename (dest)") !== newPath
          )
            throw new Error("The note's workspace path changed");
        });
        const destinationPath = fs.realpathSync.native(newPath);
        publicationLeases.completePathChange(sourcePath, destinationPath);
        return result;
      } finally {
        finishChange();
      }
    }, "FILE_RENAME_FAILED")
  );

  // 复制文件（校验源路径和目标路径都在工作区内）
  handleAppIpc(
    "file:copy",
    wrapIpcHandlerWithEvent(async (event, sourcePath: string, destPath: string) => {
      sourcePath = getWorkspaceEntryPath(event, sourcePath, "file:copy (source)");
      destPath = getWorkspaceEntryPath(event, destPath, "file:copy (dest)");
      assertRegularFilePath(sourcePath, "file:copy (source)");
      assertFileExtension(sourcePath, destPath);
      return await fileSystem.copyFile(sourcePath, destPath);
    }, "FILE_COPY_FAILED")
  );

  // 检查文件是否存在（校验路径在工作区内）
  handleAppIpc(
    "file:exists",
    wrapIpcHandlerWithEvent(async (event, filePath: string) => {
      // Test the name itself, including a broken or outbound link. Do not resolve the final component.
      const entry = getEntryInWorkspaceParent(event, filePath, "file:exists");
      assertWorkspaceLocation(event, filePath, entry);
      return !!fs.lstatSync(entry, { throwIfNoEntry: false });
    }, "FILE_EXISTS_FAILED")
  );

  // 创建文件夹（校验路径在工作区内）
  handleAppIpc(
    "folder:create",
    wrapIpcHandlerWithEvent(async (event, folderPath: string) => {
      const authorizedPath = assertWorkspaceFolderPath(event, folderPath, "folder:create", true);
      return await fileSystem.createFolder(authorizedPath);
    }, "FOLDER_CREATE_FAILED")
  );

  // 删除文件夹（校验路径在工作区内）
  handleAppIpc(
    "folder:delete",
    wrapIpcHandlerWithEvent(async (event, folderPath: string) => {
      const authorizedPath = assertWorkspaceFolderPath(event, folderPath, "folder:delete");
      const sourcePath = fs.realpathSync.native(authorizedPath);
      const finishChange = publicationLeases.beginPathChange(sourcePath, true);
      try {
        const result = await fileSystem.deleteFolder(authorizedPath);
        publicationLeases.completePathChange(sourcePath, undefined, true);
        return result;
      } finally {
        finishChange();
      }
    }, "FOLDER_DELETE_FAILED")
  );

  // 重命名文件夹（校验源路径和目标路径都在工作区内）
  handleAppIpc(
    "folder:rename",
    wrapIpcHandlerWithEvent(async (event, oldPath: string, newPath: string) => {
      oldPath = assertWorkspaceFolderPath(event, oldPath, "folder:rename (source)");
      newPath = assertWorkspaceFolderPath(event, newPath, "folder:rename (dest)", true);
      const sourcePath = fs.realpathSync.native(oldPath);
      const finishChange = publicationLeases.beginPathChange(sourcePath, true);
      try {
        const result = await fileSystem.renameFolder(oldPath, newPath);
        const destinationPath = fs.realpathSync.native(newPath);
        publicationLeases.completePathChange(sourcePath, destinationPath, true);
        return result;
      } finally {
        finishChange();
      }
    }, "FOLDER_RENAME_FAILED")
  );

  // 在文件管理器中显示文件
  handleAppIpc("shell:showItemInFolder", (event, fullPath: string): IpcResultDTO<void> => {
    try {
      const authorizedPath = assertPathInWorkspace(event, fullPath, "shell:showItemInFolder");
      shell.showItemInFolder(authorizedPath);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "SHELL_SHOW_ITEM_FAILED");
    }
  });

  handleAppIpc(
    "shell:openWith",
    wrapIpcHandlerWithEvent(async (event, fullPath: string) => {
      const scope = getCallerWorkspaceScope(event);
      await openWith(getCallerWindow(event), () => {
        if (getCallerWorkspaceScope(event).workspaceRevision !== scope.workspaceRevision)
          throw new Error("Workspace changed");
        const entry = getWorkspaceEntryPath(event, fullPath, "shell:openWith");
        assertRegularFilePath(entry, "shell:openWith");
        if (!workspaceFileKind(entry)) throw new Error("Unsupported attachment");
        return entry;
      });
    }, "SHELL_OPEN_PATH_FAILED")
  );

  // 只允许打开工作区目录或受支持的附件，拒绝被链接替换的条目。
  handleAppIpc(
    "shell:openPath",
    wrapIpcHandlerWithEvent(async (event, fullPath: string) => {
      const authorizedPath = assertPathInWorkspace(event, fullPath, "shell:openPath");
      assertWorkspaceLocation(event, fullPath, authorizedPath);
      const stat = fs.lstatSync(authorizedPath);
      if (!stat.isDirectory() && !(stat.isFile() && isReadOnlyFile(authorizedPath))) {
        throw new Error("Unsupported workspace file");
      }
      const errorMessage = await shell.openPath(authorizedPath);
      if (errorMessage) {
        throw new Error(errorMessage);
      }
    }, "SHELL_OPEN_PATH_FAILED")
  );

  handleAppIpc(
    "shell:openNoteLink",
    wrapIpcHandlerWithEvent(async (event, fullPath: string) => {
      const scope = getCallerWorkspaceScope(event);
      const resolveLink = () => {
        if (getCallerWorkspaceScope(event).workspaceRevision !== scope.workspaceRevision)
          throw new Error("Workspace changed");
        const validation = validatePathInWorkspace(scope, fullPath);
        const filePath = validation.isValid ? validation.normalizedPath : resolveLocalRegularFile(fullPath);
        if (!filePath) throw new Error("Unsupported local file link");
        if (validation.isValid) assertWorkspaceLocation(event, fullPath, filePath);
        if (validation.isValid && fs.statSync(filePath).isDirectory()) return filePath;
        assertRegularFilePath(filePath, "shell:openNoteLink");
        if (!isExternalNoteFile(filePath) && !(validation.isValid && isReadOnlyFile(filePath)))
          throw new Error("Unsupported local file link");
        return filePath;
      };
      const entry = resolveLink();
      if (fs.statSync(entry).isDirectory()) {
        const error = await shell.openPath(entry);
        if (error) throw new Error(error);
        return;
      }
      await openWith(getCallerWindow(event), () => {
        const file = resolveLink();
        assertRegularFilePath(file, "shell:openNoteLink");
        return file;
      });
    }, "SHELL_OPEN_PATH_FAILED")
  );

  // 在系统默认浏览器中打开链接
  handleAppIpc(
    "shell:openExternal",
    wrapIpcHandler(async (url: string) => {
      if (!isSafeUrl(url)) {
        const protocol = getRejectedProtocol(url);
        throw new Error(`Unsafe URL protocol: ${protocol}`);
      }
      await shell.openExternal(url);
    }, "SHELL_OPEN_EXTERNAL_FAILED")
  );

  // 获取工作区的置顶笔记
  handleAppIpc("config:getPinnedNotes", async (event, _workspacePath: string): Promise<IpcResultDTO<string[]>> => {
    try {
      const pinnedNotes = await configManager.getPinnedNotes(getCallerWorkspace(event));
      return ipcOk(pinnedNotes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_GET_PINNED_FAILED");
    }
  });

  // 设置工作区的置顶笔记
  handleAppIpc("config:setPinnedNotes", (event, _workspacePath: string, noteIds: string[]): IpcResultDTO<void> => {
    try {
      configManager.setPinnedNotes(getCallerWorkspace(event), noteIds);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_PINNED_FAILED");
    }
  });

  // 获取导出主题预设 ID
  handleAppIpc("config:getExportThemeId", (): IpcResultDTO<string> => {
    try {
      return ipcOk(configManager.getExportThemeId());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_GET_EXPORT_THEME_FAILED");
    }
  });

  // 设置导出主题预设 ID
  // themeId 格式约定：仅允许小写字母、数字和连字符（如 "tech-blue"），与主题文件命名一致
  handleAppIpc("config:setExportThemeId", (_, themeId: string): IpcResultDTO<void> => {
    try {
      if (typeof themeId !== "string" || themeId.length === 0 || themeId.length > 64 || !/^[a-z0-9-]+$/.test(themeId)) {
        return ipcErr("Invalid themeId", "CONFIG_SET_EXPORT_THEME_INVALID");
      }
      configManager.setExportThemeId(themeId);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_EXPORT_THEME_FAILED");
    }
  });

  // 获取导出布局配置
  handleAppIpc("config:getExportLayout", (): IpcResultDTO<ExportLayoutConfig> => {
    try {
      return ipcOk(configManager.getExportLayout());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_GET_EXPORT_LAYOUT_FAILED");
    }
  });

  // 设置导出布局配置（允许部分字段更新）
  handleAppIpc("config:setExportLayout", (_, patch: Partial<ExportLayoutConfig>): IpcResultDTO<void> => {
    try {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        return ipcErr("Invalid export layout patch", "CONFIG_SET_EXPORT_LAYOUT_INVALID");
      }
      const normalized = normalizeExportLayoutConfig(patch);
      const sanitizedPatch: Partial<ExportLayoutConfig> = {};
      if ("outerBackground" in patch) sanitizedPatch.outerBackground = normalized.outerBackground;
      if ("innerBackground" in patch) sanitizedPatch.innerBackground = normalized.innerBackground;
      if ("contentWidth" in patch) sanitizedPatch.contentWidth = normalized.contentWidth;
      if ("cardPadding" in patch) sanitizedPatch.cardPadding = normalized.cardPadding;
      if ("baseFontSize" in patch) sanitizedPatch.baseFontSize = normalized.baseFontSize;
      configManager.setExportLayout(sanitizedPatch);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_EXPORT_LAYOUT_FAILED");
    }
  });

  // 获取快捷键配置
  handleAppIpc("config:getShortcuts", (): IpcResultDTO<ShortcutConfig> => {
    try {
      return ipcOk(configManager.getShortcuts());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_GET_SHORTCUTS_FAILED");
    }
  });

  handleAppIpc("config:setShortcut", (_, id: ShortcutId, binding: ShortcutBinding): IpcResultDTO<ShortcutConfig> => {
    try {
      if (
        typeof id !== "string" ||
        !Object.hasOwn(DEFAULT_SHORTCUTS, id) ||
        !binding ||
        typeof binding.code !== "string" ||
        !binding.code ||
        ![binding.ctrl, binding.shift, binding.alt, binding.meta].every((value) => typeof value === "boolean")
      ) {
        throw new Error("Invalid shortcut binding");
      }
      const normalized = { ...configManager.getShortcuts(), [id]: binding };
      const shortcutPlatform = process.platform === "darwin" ? "mac" : "default";
      const menuShortcutPlatform = process.platform === "darwin" ? "mac" : "win";
      const conflicts = findShortcutConflicts(normalized, shortcutPlatform);
      if (conflicts.length > 0) {
        const ids = conflicts[0].ids.join(", ");
        return ipcErr(`Shortcut conflict detected: ${ids}`, "CONFIG_SET_SHORTCUTS_CONFLICT");
      }

      const reservedMenuShortcuts = getReservedMenuShortcuts(menuShortcutPlatform);
      for (const [id, binding] of Object.entries(normalized) as [
        keyof ShortcutConfig,
        ShortcutConfig[keyof ShortcutConfig]
      ][]) {
        const key = getShortcutBindingKey(binding, id, shortcutPlatform);
        const reservedConflict = reservedMenuShortcuts.find((item) => item.key === key);
        if (reservedConflict) {
          return ipcErr(
            `Shortcut conflicts with menu action: ${reservedConflict.action}`,
            "CONFIG_SET_SHORTCUTS_RESERVED_CONFLICT"
          );
        }
      }

      configManager.setShortcuts(normalized);
      for (const { window } of windowManager.getAllEntries()) {
        if (!window.isDestroyed()) window.webContents.send("config:shortcutsChanged", normalized);
      }
      return ipcOk(normalized);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_SHORTCUTS_FAILED");
    }
  });

  // 获取全部 GitHub 项目配置
  handleAppIpc(
    "config:getGitHubProjectConfigs",
    (): IpcResultDTO<{ projectConfigs: GitHubProjectConfigMap; activeProjectKey: string }> => {
      try {
        return ipcOk({
          projectConfigs: configManager.getPublicGitHubProjectConfigs(),
          activeProjectKey: configManager.getGitHubActiveProjectKey()
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return ipcErr(message, "CONFIG_GET_GITHUB_PROJECTS_FAILED");
      }
    }
  );

  // 获取 GitHub 配置
  handleAppIpc("config:getGitHubConfig", (_, projectKey?: string): IpcResultDTO<GitHubConfig> => {
    try {
      return ipcOk({ ...configManager.getGitHubConfig(projectKey), token: "" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_GET_GITHUB_FAILED");
    }
  });

  // 设置 GitHub 配置
  handleAppIpc("config:setGitHubConfig", (_, config: GitHubConfig, projectKey?: string): IpcResultDTO<void> => {
    try {
      if (!config || typeof config !== "object") {
        return ipcErr("Invalid GitHub config", "CONFIG_SET_GITHUB_INVALID");
      }
      configManager.setGitHubConfig(config, projectKey);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_GITHUB_FAILED");
    }
  });

  // 设置 GitHub 当前选中的项目键
  handleAppIpc("config:setGitHubActiveProjectKey", (_, projectKey: string): IpcResultDTO<void> => {
    try {
      configManager.setGitHubActiveProjectKey(projectKey);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_SET_GITHUB_ACTIVE_FAILED");
    }
  });

  // 删除指定 GitHub 项目配置
  handleAppIpc("config:removeGitHubProjectConfig", (_, projectKey: string): IpcResultDTO<void> => {
    try {
      const normalizedKey = String(projectKey || "").trim();
      if (!normalizedKey) {
        return ipcErr("Invalid GitHub project key", "CONFIG_REMOVE_GITHUB_PROJECT_INVALID");
      }
      configManager.removeGitHubProjectConfig(normalizedKey);
      return ipcOk(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ipcErr(message, "CONFIG_REMOVE_GITHUB_PROJECT_FAILED");
    }
  });
}
