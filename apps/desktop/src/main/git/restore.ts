import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { isValidWorkspaceEntryName, isValidWorkspaceFolderName } from "@shared/file-name";
import type { GitRestorePreview, GitRestoreRequest } from "@shared/git";
import { MAX_WORKSPACE_DEPTH } from "@shared/workspace-policy";
import { revertHunk } from "../collaboration/partial-restore";
import { writeExistingFile } from "../file-system/guarded-write";
import { writeStagedFile } from "../file-system/staged-output";

export type RestorePlan =
  | Exclude<GitRestorePreview, { status: "ready" }>
  | {
      status: "ready";
      key: string;
      current: string | null;
      next: string;
      identity: string;
      mode: number;
    };

// A historical path can now be missing, redirected, or occupied by another repository.
// Walk every parent without following links, including when recreating a deleted note.
export function inspectTarget(root: string, file: string, createParents = false) {
  const parts = file.split("/");
  const name = parts.pop()!;
  if (
    !isValidWorkspaceEntryName(name) ||
    parts.length > MAX_WORKSPACE_DEPTH ||
    !parts.every(isValidWorkspaceFolderName)
  )
    throw new Error("Unsafe restore path");
  const base = lstatSync(root, { bigint: true });
  if (!base.isDirectory()) throw new Error("Workspace moved");
  let parent = root;
  for (const folder of parts) {
    parent = path.join(parent, folder);
    if (createParents && !lstatSync(parent, { throwIfNoEntry: false })) mkdirSync(parent, { mode: 0o700 });
    const dir = lstatSync(parent, { throwIfNoEntry: false });
    if (!dir) break;
    if (!dir.isDirectory() || lstatSync(path.join(parent, ".git"), { throwIfNoEntry: false }))
      throw new Error("Unsafe restore folder");
  }
  const target = path.join(root, file);
  const stat = lstatSync(target, { bigint: true, throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1n)) throw new Error("Not an independent regular file");
  const identity = [
    base.dev,
    base.ino,
    stat?.dev,
    stat?.ino,
    stat?.mode,
    stat?.size,
    stat?.mtimeNs,
    stat?.ctimeNs
  ].join(":");
  return { target, identity, exists: !!stat };
}

export function planRestore(
  root: string,
  request: GitRestoreRequest,
  before: string | null,
  after: string | null,
  current: string | null,
  identity: string,
  mode: number,
  dirty: boolean
): RestorePlan {
  let next = request.side === "before" ? before : after;
  if (next === null) return { status: "unavailable" };
  if (request.chunk) {
    if (current === null || before === null || after === null) return { status: "unavailable" };
    if (current === before) return { status: "same" };
    try {
      next = revertHunk(before, after, current, request.chunk);
    } catch {
      return { status: "overlap" };
    }
  }
  if (next === current) return { status: "same" };
  if (!request.chunk && dirty) return { status: "unstaged" };
  // Bind confirmation to exactly one checkout, target, selection and pair of contents.
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        root,
        request.head,
        request.stagedKey,
        request.hash,
        request.file,
        request.side,
        request.chunk?.fromA,
        request.chunk?.fromB,
        identity,
        mode,
        current,
        next
      ])
    )
    .digest("hex");
  return { status: "ready", key, current, next, identity, mode };
}

export async function applyRestore(
  root: string,
  file: string,
  plan: Extract<RestorePlan, { status: "ready" }>,
  valid: () => boolean
) {
  const verify = () => {
    if (!valid() || inspectTarget(root, file).identity !== plan.identity) throw new Error("Restore target changed");
  };
  verify();
  if (plan.current === null) {
    const { target } = inspectTarget(root, file, true);
    await writeStagedFile(target, plan.next, { mode: plan.mode, verifyDestination: verify });
  } else {
    const target = path.join(root, file);
    if (realpathSync.native(target).normalize() !== path.join(realpathSync.native(root), file).normalize())
      throw new Error("File was redirected");
    await writeExistingFile(target, plan.next, plan.current, verify);
  }
}
