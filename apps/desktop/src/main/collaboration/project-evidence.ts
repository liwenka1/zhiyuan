import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { workspaceFileMode } from "@shared/workspace-files";
import { isValidWorkspaceEntryName, isValidWorkspaceFolderName } from "@shared/file-name";
import { MAX_WORKSPACE_DEPTH } from "@shared/workspace-policy";
import { inspectTarget } from "../git/restore";
import { fileIdentity } from "./history";
import { requireInput } from "./notebook";

export interface Patch {
  path: string;
  kind: { type: "add" | "delete" | "update"; move_path?: string | null };
  diff: string;
}
export interface VerifiedChange {
  file: string;
  before: string | null;
  after: string | null;
  identity: string | null;
}

export function eligible(file: string) {
  if (typeof file !== "string" || workspaceFileMode(file) !== "edit") return false;
  const parts = file.split("/");
  return (
    isValidWorkspaceEntryName(parts.pop()!) &&
    parts.length <= MAX_WORKSPACE_DEPTH &&
    parts.every(isValidWorkspaceFolderName)
  );
}

const digest = (text: string | null) => (text === null ? null : createHash("sha256").update(text).digest("hex"));
const maxBytes = 2 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// No traversal through links, nested repositories, hidden folders or hard-linked files.
async function read(root: string, file: string) {
  requireInput(eligible(file));
  const { target, exists, identity } = inspectTarget(root, file);
  if (!exists) return null;
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    requireInput(stat.size <= maxBytes && stat.isFile() && stat.nlink === 1);
    const text = decoder.decode(await handle.readFile());
    requireInput(!text.includes("\0") && inspectTarget(root, file).identity === identity);
    return { text, identity: fileIdentity(target), birth: stat.birthtimeMs };
  } finally {
    await handle.close();
  }
}

// Invert only exact unified hunks, at their recorded positions. The final digest
// comparison below rules out edits outside the hunks, including concurrent edits.
export function reversePatch(after: string, diff: string) {
  const lines = after.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const patch = diff.split("\n");
  if (patch.at(-1) === "") patch.pop();
  const result: string[] = [];
  let cursor = 0;
  for (let p = 0; p < patch.length; ) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/.exec(patch[p++]);
    requireInput(header);
    const prev = Number(header[2] ?? 1),
      next = Number(header[4] ?? 1);
    const start = Number(header[3]) - (next ? 1 : 0);
    requireInput(start >= cursor && start <= lines.length);
    while (cursor < start) result.push(lines[cursor++]);
    requireInput(result.length === Number(header[1]) - (prev ? 1 : 0));
    let removed = 0,
      added = 0;
    while (p < patch.length && !patch[p].startsWith("@@ ")) {
      const row = patch[p++],
        op = row[0];
      requireInput(op === " " || op === "-" || op === "+");
      let text = row.slice(1);
      if (patch[p] === "\\ No newline at end of file") p++;
      else text += "\n";
      if (op !== "-") {
        requireInput(lines[cursor++] === text);
        added++;
      }
      if (op !== "+") {
        result.push(text);
        removed++;
      }
    }
    requireInput(removed === prev && added === next);
  }
  return result.join("") + lines.slice(cursor).join("");
}

export class ProjectEvidence {
  private readonly base = new Map<string, string | null>();
  private readonly started = Date.now();
  private constructor(
    private root: string,
    private includeNew: boolean
  ) {}

  static async capture(root: string, files: string[], includeNew: boolean, valid: () => boolean) {
    const evidence = new ProjectEvidence(root, includeNew);
    // Hold hashes only. No unchanged source is copied to the archive or sent to the client.
    for (let i = 0; i < files.length; i += 12) {
      requireInput(valid());
      await Promise.all(
        files.slice(i, i + 12).map(async (file) => {
          try {
            const data = await read(root, file);
            evidence.base.set(file, digest(data?.text ?? null));
          } catch {
            /* Unsupported or moving files cannot be used as evidence. */
          }
        })
      );
    }
    return evidence;
  }
  async verify(patches: Patch[], valid: () => boolean) {
    const byFile = new Map<string, Patch[]>();
    const changes: VerifiedChange[] = [];
    let omitted = 0,
      total = 0;
    for (const patch of patches) {
      if (typeof patch?.path !== "string") {
        omitted++;
        continue;
      }
      const file = path.relative(this.root, path.resolve(this.root, patch.path)).split(path.sep).join("/");
      if (!eligible(file) || /^wiki\//i.test(file)) {
        omitted++;
        continue;
      }
      const rows = byFile.get(file) ?? [];
      rows.push(patch);
      byFile.set(file, rows);
    }
    for (const [file, rows] of byFile) {
      requireInput(valid());
      try {
        const seen = this.base.has(file);
        requireInput(seen || (this.includeNew && rows[0].kind.type === "add"));
        const live = await read(this.root, file);
        if (!seen) requireInput(live && live.birth >= this.started);
        const after = live?.text ?? null;
        let before: string | null = after;
        for (const row of rows.reverse()) {
          requireInput(
            !row.kind.move_path &&
              typeof row.diff === "string" &&
              Buffer.byteLength(row.diff) <= 2 * maxBytes &&
              !row.diff.includes("\0")
          );
          if (row.kind.type === "add") {
            requireInput(before === row.diff);
            before = null;
          } else if (row.kind.type === "delete") {
            requireInput(before === null);
            before = row.diff;
          } else {
            requireInput(row.kind.type === "update" && before !== null);
            before = reversePatch(before, row.diff);
          }
          requireInput(before === null || Buffer.byteLength(before) <= maxBytes);
        }
        requireInput(digest(before) === (this.base.get(file) ?? null));
        if (before === after) continue;
        total += Buffer.byteLength(before ?? "") + Buffer.byteLength(after ?? "");
        requireInput(total <= 32 * 1024 * 1024);
        changes.push({ file, before, after, identity: live?.identity ?? null });
      } catch {
        omitted++;
      }
    }
    return { changes, omitted };
  }
}
