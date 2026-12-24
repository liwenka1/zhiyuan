function normSlashes(p: string): string {
  return p.replaceAll("\\", "/");
}

const WINDOWS_PATH = /^[a-z]:[\\/]|^\\\\/i;

export function normalizeWorkspacePath(filePath: string): string {
  // Electron provides absolute native paths. A backslash is part of a filename on POSIX.
  const normalized = WINDOWS_PATH.test(filePath) ? normSlashes(filePath) : filePath;
  return normalized.replace(/([^/])\/{2,}/g, "$1/").replace(/\/+$/, "");
}

export function joinWorkspacePath(directory: string, relativePath: string): string {
  const filePath = `${normalizeWorkspacePath(directory)}/${relativePath}`;
  return WINDOWS_PATH.test(directory) ? filePath.replaceAll("/", "\\") : filePath;
}

export function getWorkspaceRelativePath(workspacePath: string, filePath: string): string | null {
  const workspace = normalizeWorkspacePath(workspacePath);
  const file = normalizeWorkspacePath(filePath);
  if (file === workspace) return "";
  return file.startsWith(`${workspace}/`) ? file.slice(workspace.length + 1) : null;
}

export function parentFolderId(id: string): string | null {
  const end = id.lastIndexOf("/");
  return end > 0 ? id.slice(0, end) : null;
}

export function inFolder(id: string | null | undefined, parent: string, recursive = true): boolean {
  return id === parent || !!(recursive && id?.startsWith(`${parent}/`));
}

export function getWorkspaceEntryName(relativePath: string): string {
  return relativePath.slice(relativePath.lastIndexOf("/") + 1);
}

/**
 * 笔记绝对路径（统一为正斜杠，便于剪贴板与跨平台展示）
 */
export function resolveNoteAbsolutePath(
  note: { id: string; filePath?: string },
  workspacePath: string | undefined | null
): string | null {
  if (note.filePath && (note.filePath.startsWith("/") || WINDOWS_PATH.test(note.filePath))) {
    return normalizeWorkspacePath(note.filePath);
  }
  const relative = note.filePath || note.id;
  return relative && workspacePath ? normalizeWorkspacePath(joinWorkspacePath(workspacePath, relative)) : null;
}

/**
 * 相对工作区根的路径（正斜杠）
 */
export function resolveNoteRelativePath(
  note: { id: string; filePath?: string },
  workspacePath: string | undefined | null
): string | null {
  if (!note.id) return null;
  if (workspacePath && note.filePath) {
    return getWorkspaceRelativePath(workspacePath, note.filePath) ?? note.id;
  }
  return note.id;
}

export function resolveFolderAbsolutePath(
  folder: { path?: string; name: string; id?: string },
  workspacePath: string | undefined | null
): string | null {
  if (folder.path) return normSlashes(folder.path);
  if (!workspacePath) return null;
  const ws = normSlashes(workspacePath).replace(/\/$/, "");
  return `${ws}/${normSlashes(folder.id ?? folder.name).replace(/^\//, "")}`;
}

export function resolveFolderRelativePath(
  folder: { path?: string; id: string; name: string },
  workspacePath: string | undefined | null
): string | null {
  const abs = resolveFolderAbsolutePath(folder, workspacePath);
  if (workspacePath && abs) {
    const ws = normSlashes(workspacePath).replace(/\/$/, "");
    if (abs.startsWith(`${ws}/`)) return abs.slice(ws.length + 1);
    if (abs === ws) return "";
  }
  return normSlashes(folder.id);
}
