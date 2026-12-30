import { createHash } from "node:crypto";
import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { setImmediate as yieldToApp } from "node:timers/promises";
import path from "node:path";
import type { HistoryStorage } from "@shared/workspace-care";
import { manifestLimit, parseManifest, readSnapshot, taskName } from "./history";
import { backupCopy, readRegular } from "./safe-metadata";
import { requireInput } from "./notebook";

const grace = 7 * 24 * 60 * 60 * 1000;
const objectName = /^[a-f0-9]{64}$/;
function directory(dir: string) {
  const s = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!s) return "";
  requireInput(s.isDirectory(), "Unsafe archive");
  return [s.dev, s.ino, s.mtimeNs, s.ctimeNs].join("/");
}

// Only immutable content objects can be reclaimed. Include every intermediate
// version and mirror, not just visible tasks. Never clean during a pending write.
export async function historyStorage(root: string, valid: () => boolean, confirmed?: string): Promise<HistoryStorage> {
  const base = path.join(root, ".zhiyuan"),
    tasks = path.join(base, "tasks"),
    objects = path.join(base, "objects");
  const mark = () => [root, directory(base), directory(tasks), directory(objects)].join("|");
  const stamp = mark();
  const assertCurrent = () => requireInput(valid() && stamp === mark(), "Archive changed");
  const kept = new Set<string>();
  const metadata = new Map<string, string>();
  const identity = (file: string) => {
    const s = lstatSync(file, { bigint: true });
    return [s.dev, s.ino, s.ctimeNs, s.mtimeNs, s.size].join("/");
  };
  const garbage: { name: string; size: number; stamp: string }[] = [];
  const hash = createHash("sha256").update(stamp);
  let bytes = 0,
    blocked = false,
    start = performance.now();
  for (const dir of [tasks, objects]) {
    if (!directory(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (performance.now() - start > 6) {
        await yieldToApp();
        assertCurrent();
        start = performance.now();
      }
      const file = path.join(dir, name);
      const stat = lstatSync(file, { bigint: true });
      if (!stat.isFile() || stat.nlink !== 1n) {
        blocked = true;
        continue;
      }
      const size = Number(stat.size);
      bytes += size;
      const key = [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("/");
      hash.update(name + ":" + key + ";");
      if (dir === tasks) {
        if (name === ".DS_Store") continue;
        if (confirmed !== undefined) metadata.set(file, key);
        const id = name.split(".")[0];
        const main = path.join(dir, id + ".json");
        const mirror = name === id + ".json.bak";
        if (!taskName.test(id) || (!mirror && name !== id + ".json")) {
          blocked = true;
          continue;
        }
        try {
          const body = mirror ? backupCopy(main, manifestLimit) : readRegular(main, manifestLimit);
          for (const entry of parseManifest(body, id).changes) {
            if (entry.before) kept.add(entry.before);
            if (entry.after) kept.add(entry.after);
          }
        } catch {
          blocked = true;
        }
      } else if (objectName.test(name) && !kept.has(name) && Date.now() - Number(stat.mtimeMs) > grace) {
        try {
          readSnapshot(file, name);
          garbage.push({ name, stamp: key, size });
        } catch {
          // Unknown or damaged objects are not disposable.
          blocked = true;
        }
      }
    }
  }
  assertCurrent();
  const token = hash.update(JSON.stringify(garbage)).digest("hex");
  if (confirmed !== undefined) {
    requireInput(!blocked && token === confirmed && garbage.length, "Archive changed");
    // No await between the final manifest check and removal. No in-process
    // save can publish a reference in the middle of this operation.
    for (const [file, key] of metadata) requireInput(identity(file) === key, "Task changed");
    assertCurrent();
    for (const item of garbage) {
      const file = path.join(objects, item.name);
      const s = lstatSync(file, { bigint: true });
      requireInput(
        valid() &&
          s.isFile() &&
          s.nlink === 1n &&
          [s.dev, s.ino, s.ctimeNs, s.mtimeNs, s.size].join("/") === item.stamp,
        "Object changed"
      );
      unlinkSync(file);
    }
    return historyStorage(root, valid);
  }
  return {
    bytes,
    blocked,
    token,
    orphans: blocked ? 0 : garbage.length,
    reclaimable: blocked ? 0 : garbage.reduce((sum, g) => sum + g.size, 0)
  };
}
