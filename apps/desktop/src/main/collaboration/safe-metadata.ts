import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { MetadataIssue, MetadataTarget } from "@shared/workspace-care";
import { requireInput } from "./notebook";

const checksum = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const options = { mode: 0o600, flag: "wx" };

// A recovery copy is a mirror of the last published metadata, never an
// alternative source of truth or a reason to retry an already completed edit.
export function mirror(file: string, data: string) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, checksum(Buffer.from(data)) + "\n" + data, options);
    renameSync(tmp, file + ".bak");
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* A failed backup must not mask the original write. */
    }
  }
}
export function readRegular(file: string, limit: number) {
  const stat = lstatSync(file);
  requireInput(stat.isFile() && stat.nlink === 1 && stat.size <= limit, "Invalid metadata");
  return readFileSync(file);
}
export function backupCopy(file: string, limit: number) {
  const saved = readRegular(file + ".bak", limit + 65);
  const text = saved.subarray(65);
  requireInput(saved[64] === 10 && checksum(text) === saved.subarray(0, 64).toString(), "Invalid backup");
  return text;
}

export class BrokenMetadata {
  readonly issue: MetadataIssue;
  constructor(
    private file: string,
    target: MetadataTarget,
    private limit: number,
    private validate: (contents: Buffer) => void
  ) {
    this.issue = { ...target };
    try {
      const { token } = this.inspect();
      this.issue.backup = { token, time: lstatSync(file + ".bak").mtimeMs };
    } catch {
      /* Keep the issue visible even if the backup is missing or unreadable. */
    }
  }
  private inspect() {
    const original = readRegular(this.file, this.limit);
    let broken = false;
    try {
      this.validate(original);
    } catch {
      broken = true;
    }
    requireInput(broken, "Metadata has changed");
    const copy = backupCopy(this.file, this.limit);
    this.validate(copy);
    return { original, copy, token: checksum(original) + checksum(copy) };
  }
  locate() {
    const stat = lstatSync(this.file);
    requireInput(stat.isFile() && !stat.isSymbolicLink());
    return this.file;
  }
  recover(token?: string) {
    requireInput(token && this.issue.backup?.token === token, "Recovery changed");
    const { original, copy, token: current } = this.inspect();
    requireInput(current === token, "Recovery changed");
    const damaged = this.file + "." + randomUUID() + ".damaged";
    const tmp = this.file + "." + randomUUID() + ".tmp";
    writeFileSync(damaged, original, options);
    writeFileSync(tmp, copy, options);
    try {
      requireInput(readRegular(this.file, this.limit).equals(original), "Metadata changed");
      renameSync(tmp, this.file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
}
