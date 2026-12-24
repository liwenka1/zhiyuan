import { workspaceFileKind } from "@shared/workspace-files";
import type { FileHandle } from "node:fs/promises";
import fs from "node:fs";

export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export function checkText(filePath: string, content: string) {
  if (
    workspaceFileKind(filePath) === "text" &&
    (content.includes("\0") || Buffer.byteLength(content) > MAX_SOURCE_BYTES)
  )
    throw new Error("Invalid or oversized text file");
}

// Reject lossy decoding before edit, search or overwrite. Preserve the UTF-8 BOM.
export async function readText(filePath: string, handle?: FileHandle): Promise<string> {
  if (workspaceFileKind(filePath) !== "text") return fs.promises.readFile(handle ?? filePath, "utf8");
  const file =
    handle ??
    (await fs.promises.open(
      filePath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
    ));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_SOURCE_BYTES) throw new Error("Invalid or oversized text file");
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.readFile());
    checkText(filePath, content);
    return content;
  } finally {
    if (!handle) await file.close();
  }
}
