import fs from "node:fs";
import path from "node:path";
import { isValidWorkspaceEntryName, numberedFileName } from "@shared/file-name";
import { isAttachment, workspaceFileKind } from "@shared/workspace-files";
import type { WorkspaceImportResult, SkippedWorkspaceFile, RenamedWorkspaceFile } from "@shared";
import { isIgnoredWorkspaceDirectory, MAX_WORKSPACE_DEPTH } from "./policy";
import { validatePathInWorkspace, type WorkspacePathScope } from "../security/path-validator";
import { renameExclusive } from "../file-system/exclusive-rename";

type VerifyTarget = (target: string) => void;

async function withAvailableName<T>(requested: string, save: (candidate: string) => T | Promise<T>): Promise<T> {
  const { dir, name, ext } = path.parse(requested);
  let maxBytes: number | undefined;
  let index = 0;
  while (index < 10_000) {
    const candidate = index ? path.join(dir, numberedFileName(name, ext, index, maxBytes)) : requested;
    try {
      // Treat existing entries (including links and case variants) as collisions without following them.
      // The exclusive copy/rename below still guards against concurrent writes.
      if (fs.lstatSync(candidate, { throwIfNoEntry: false })) {
        index++;
        continue;
      }
      return await save(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") index++;
      else if (code === "ENAMETOOLONG" && index) maxBytes = Buffer.byteLength(path.basename(candidate)) - 1;
      else throw error;
    }
  }
  throw new Error("Cannot find an available file name");
}

interface Destination {
  scope: WorkspacePathScope;
  root: string;
  dir: string;
  displayDir: string;
  verify: VerifyTarget;
}

async function copyTree(source: string, destination: Destination, fileName: string, skipped: SkippedWorkspaceFile[]) {
  const { dir, verify, root } = destination;
  if (validatePathInWorkspace(source, dir).isValid) throw new Error("Cannot copy a directory into itself");
  const depth = path.relative(root, dir).split(path.sep).filter(Boolean).length + 1;
  if (depth > MAX_WORKSPACE_DEPTH) throw new Error("Folder exceeds the workspace scan depth");

  // Populate an invisible sibling first. A collision must never merge two trees.
  verify(dir);
  const staging = await fs.promises.mkdtemp(path.join(dir, ".zhiyuan-import-"));
  const identity = fs.lstatSync(staging, { bigint: true });
  const ownsStaging = () => {
    const current = fs.lstatSync(staging, { bigint: true, throwIfNoEntry: false });
    return current?.isDirectory() && current.dev === identity.dev && current.ino === identity.ino;
  };
  const files: string[] = [];
  const copyDirectory = async (relative: string, level: number) => {
    const from = path.join(source, relative);
    if (fs.realpathSync.native(from) !== from) throw new Error("Source folder changed");
    for (const entry of await fs.promises.readdir(from, { withFileTypes: true })) {
      const child = path.join(relative, entry.name);
      const original = path.join(source, child);
      const target = path.join(staging, child);
      const skip = (reason: SkippedWorkspaceFile["reason"]) =>
        skipped.push({ fileName: path.join(fileName, child), reason });
      if (entry.name.startsWith(".")) continue;
      if (!isValidWorkspaceEntryName(entry.name)) {
        skip("invalidName");
        continue;
      }
      if (entry.isDirectory() && isIgnoredWorkspaceDirectory(entry.name)) continue;
      if (entry.isDirectory() ? level >= MAX_WORKSPACE_DEPTH : !entry.isFile() || !workspaceFileKind(entry.name)) {
        skip("unsupportedType");
        continue;
      }
      verify(target);
      if (!ownsStaging() || fs.realpathSync.native(original) !== original) throw new Error("Import path changed");
      if (entry.isDirectory()) {
        await fs.promises.mkdir(target);
        await copyDirectory(child, level + 1);
      } else {
        await fs.promises.copyFile(original, target, fs.constants.COPYFILE_EXCL);
        files.push(child);
      }
    }
  };
  let committed = false;
  try {
    await copyDirectory("", depth);
    const saved = await withAvailableName(path.join(dir, fileName), async (candidate) => {
      verify(candidate);
      if (!ownsStaging()) throw new Error("Import directory changed");
      await renameExclusive(staging, candidate);
      committed = true;
      return candidate;
    });
    return { saved, files };
  } finally {
    if (!committed && ownsStaging()) await fs.promises.rm(staging, { recursive: true, force: true });
  }
}

/** A trusted drop grants only the selected entries. Never follow references in the document. */
export async function importDroppedFiles(sources: string[], destination: Destination): Promise<WorkspaceImportResult> {
  const { dir, displayDir, root, scope, verify } = destination;
  const importedPaths: string[] = [];
  const attachmentIds: string[] = [];
  const importedFolders: string[] = [];
  const skippedFiles: SkippedWorkspaceFile[] = [];
  const renamedFiles: RenamedWorkspaceFile[] = [];
  let importedCount = 0;
  for (const filePath of sources) {
    verify(dir);
    const fileName = typeof filePath === "string" ? path.basename(filePath) : "";
    if (!isValidWorkspaceEntryName(fileName)) {
      skippedFiles.push({ fileName, reason: fileName.startsWith(".") ? "hiddenFile" : "invalidName" });
      continue;
    }
    let source: string;
    let directory: boolean;
    try {
      if (!path.isAbsolute(filePath)) throw new Error("Invalid path");
      const stat = await fs.promises.lstat(filePath);
      directory = stat.isDirectory();
      if (!directory && !stat.isFile()) throw new Error("Expected a regular file or directory");
      if (directory ? isIgnoredWorkspaceDirectory(fileName) : !workspaceFileKind(fileName)) {
        skippedFiles.push({ fileName, reason: "unsupportedType" });
        continue;
      }
      source = await fs.promises.realpath(filePath);
      const resolved = fs.lstatSync(source);
      if (stat.dev !== resolved.dev || stat.ino !== resolved.ino) throw new Error("The source changed");
    } catch {
      skippedFiles.push({ fileName, reason: "sourceUnavailable" });
      continue;
    }
    verify(dir);
    const existing = validatePathInWorkspace(scope, source);
    if (existing.isValid) {
      const existingNoteId = path.relative(root, existing.normalizedPath).split(path.sep).join("/");
      if (!directory && isAttachment(existingNoteId)) attachmentIds.push(existingNoteId);
      skippedFiles.push({ fileName, reason: "alreadyInWorkspace", existingNoteId });
      continue;
    }
    try {
      let savedName: string;
      if (directory) {
        const { saved, files } = await copyTree(source, destination, fileName, skippedFiles);
        savedName = path.basename(saved);
        const folder = path.join(displayDir, savedName);
        importedFolders.push(folder);
        for (const child of files) importedPaths.push(path.join(folder, child));
        importedCount += Math.max(1, files.length);
      } else {
        const saved = await withAvailableName(path.join(dir, fileName), async (candidate) => {
          verify(candidate);
          if (fs.realpathSync.native(source) !== source || !fs.lstatSync(source).isFile())
            throw new Error("Source changed");
          await fs.promises.copyFile(source, candidate, fs.constants.COPYFILE_EXCL);
          return candidate;
        });
        savedName = path.basename(saved);
        importedPaths.push(path.join(displayDir, savedName));
        if (isAttachment(savedName)) attachmentIds.push(path.relative(root, saved).split(path.sep).join("/"));
        importedCount++;
      }
      if (fileName !== savedName) renamedFiles.push({ originalName: fileName, savedName });
    } catch {
      verify(dir);
      skippedFiles.push({ fileName, reason: "copyFailed" });
    }
  }
  verify(dir);
  return {
    importedCount,
    importedPaths,
    skippedFiles,
    renamedFiles,
    skippedCount: skippedFiles.length,
    alreadyInWorkspaceCount: skippedFiles.filter((file) => file.reason === "alreadyInWorkspace").length,
    ...(attachmentIds.length ? { attachmentIds } : {}),
    ...(importedFolders.length ? { importedFolders } : {})
  };
}
