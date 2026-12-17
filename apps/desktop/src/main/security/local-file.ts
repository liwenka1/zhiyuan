import fs from "node:fs";
import path from "node:path";

import { getLocalMediaType } from "@shared/workspace-files";

export { getLocalMediaType };

const documentExtensions = new Set([
  ".csv",
  ".doc",
  ".docx",
  ".epub",
  ".html",
  ".json",
  ".markdown",
  ".md",
  ".odf",
  ".odp",
  ".ods",
  ".odt",
  ".pdf",
  ".ppt",
  ".pptx",
  ".rtf",
  ".tsv",
  ".txt",
  ".xls",
  ".xlsx",
  ".xml",
  ".yaml",
  ".yml",
  ".zip"
]);

export function isExternalNoteFile(filePath: string): boolean {
  return !!getLocalMediaType(filePath) || documentExtensions.has(path.extname(filePath).toLowerCase());
}

export function isWindowsNetworkPath(filePath: string): boolean {
  return process.platform === "win32" && /^[/\\]{2}/.test(filePath);
}

export function resolveLocalRegularFile(filePath: unknown, allowNetworkPath = false): string | null {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) || filePath.includes("\0")) return null;
  // Remote share paths and special Windows namespaces are outside local file previews.
  if (!allowNetworkPath && isWindowsNetworkPath(filePath)) return null;
  try {
    const resolved = fs.realpathSync.native(filePath);
    return (allowNetworkPath || !isWindowsNetworkPath(resolved)) && fs.statSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }
}
