import { setImmediate as yieldToApp } from "node:timers/promises";
import { BrokenMetadata, mirror, readRegular } from "./safe-metadata";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import type { RevisionInfo, Revision, RevisionRequest, ShareNotes } from "@shared/collaboration";
import { requireInput } from "./notebook";
import { revertHunk } from "./partial-restore";

export interface Activity {
  groupId: string;
  goal: string;
  sources: string[];
  origin?: RevisionInfo["origin"];
  commits?: string[];
  omitted?: number;
  recording?: boolean;
}

// The authorization key is never copied into task metadata. Changed files have full local snapshots.
export function activity(share: ShareNotes): Activity {
  return {
    groupId: randomUUID(),
    goal: share.goal ?? "",
    sources: [...share.ids, ...(share.references ?? []), ...(share.documents ?? [])]
  };
}

export function fileIdentity(file: string) {
  const stat = lstatSync(file, { bigint: true });
  requireInput(stat.isFile(), "Invalid note");
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

export type Entry = Pick<RevisionInfo, "file" | "reason" | "action"> & Pick<Revision, "before" | "after">;
interface Change extends Entry {
  id: number;
  created: number;
  identity: string | null;
}
interface Task extends Activity {
  format: 1;
  changes: Change[];
}

type HistoryRow = { task: Task; change: Change };
export const taskName = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const objectName = /^[a-f0-9]{64}$/;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export const manifestLimit = 8 * 1024 * 1024;
const limit = manifestLimit;
let lastId = 0;
export const recording = new Set<string>();

function ensureDirectory(root: string, segments: string[], create = false) {
  let directory = root;
  for (const name of segments) {
    directory = path.join(directory, name);
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    if (!stat) {
      if (!create) return undefined;
      mkdirSync(directory, { mode: 0o700 });
    }
    requireInput(lstatSync(directory).isDirectory(), "Invalid history directory");
  }
  return directory;
}

export function readSnapshot(file: string, name: string) {
  const stat = lstatSync(file);
  requireInput(stat.isFile() && stat.size <= limit, "Invalid history entry");
  const text = gunzipSync(readFileSync(file), { maxOutputLength: limit }).toString("utf8");
  requireInput(hash(text) === name, "Damaged snapshot");
  return text;
}

function readTask(directory: string, groupId: string) {
  requireInput(taskName.test(groupId));
  return parseManifest(readRegular(path.join(directory, groupId + ".json"), limit), groupId);
}
export function parseManifest(dataBytes: Buffer, groupId: string): Task {
  requireInput(taskName.test(groupId));
  const data: Task = JSON.parse(dataBytes.toString("utf8"));
  requireInput(
    data.format === 1 &&
      data.groupId === groupId &&
      typeof data.goal === "string" &&
      Array.isArray(data.sources) &&
      data.sources.every((s) => typeof s === "string") &&
      (data.commits === undefined ||
        (Array.isArray(data.commits) &&
          data.commits.every((c) => typeof c === "string" && /^[a-f0-9]{40,64}$/.test(c)))) &&
      Array.isArray(data.changes)
  );
  for (const entry of data.changes) {
    requireInput(
      Number.isSafeInteger(entry.id) &&
        entry.id > 0 &&
        Number.isSafeInteger(entry.created) &&
        typeof entry.file === "string" &&
        typeof entry.reason === "string" &&
        ["create", "edit", "undo", "restore", "reply"].includes(entry.action) &&
        [entry.before, entry.after].every(
          (name) => name === null || (typeof name === "string" && objectName.test(name))
        )
    );
  }
  return data;
}

// Immutable compressed snapshots. Task manifests contain only relative paths and content IDs.
export class NoteHistory {
  private cached?: { stamp: string; rows: HistoryRow[]; issues: BrokenMetadata[] };
  private files = new Map<string, { stamp: string; task: Task }>();
  private loading?: Promise<void>;
  constructor(readonly workspace: string) {}
  private directory(type: "objects" | "tasks", create = false) {
    return ensureDirectory(this.workspace, [".zhiyuan", type], create);
  }
  private read(name: string | null) {
    if (name === null) return null;
    requireInput(objectName.test(name));
    const dir = this.directory("objects");
    requireInput(dir);
    return readSnapshot(path.join(dir, name), name);
  }
  private put(text: string | null) {
    if (text === null) return null;
    const name = hash(text);
    const dir = this.directory("objects", true)!;
    const target = path.join(dir, name);
    if (lstatSync(target, { throwIfNoEntry: false })) {
      requireInput(this.read(name) === text);
    } else {
      requireInput(Buffer.byteLength(text) < limit);
      const temp = path.join(dir, "." + randomUUID());
      writeFileSync(temp, gzipSync(text, { level: 1 }), { flag: "wx", mode: 0o600 });
      renameSync(temp, target);
    }
    return name;
  }
  private stamp(dir: string) {
    const s = lstatSync(dir, { bigint: true });
    requireInput(s.isDirectory());
    return [s.dev, s.ino, s.ctimeNs, s.mtimeNs].join("/");
  }
  issue(id: string) {
    const dir = this.directory("tasks");
    requireInput(dir && taskName.test(id));
    return new BrokenMetadata(path.join(dir, id + ".json"), { kind: "history", id }, limit, (b) =>
      parseManifest(b, id)
    );
  }
  // Both synchronous actions and interruptible first-page reads build the
  // same index. Never publish partial results from a changed directory.
  private *scan(force = false) {
    const dir = this.directory("tasks");
    if (!dir) {
      this.cached = undefined;
      this.files.clear();
      return;
    }
    const stamp = this.stamp(dir);
    if (!force && this.cached?.stamp === stamp) return;
    const files = new Map<string, { stamp: string; task: Task }>();
    const rows: HistoryRow[] = [];
    const issues: BrokenMetadata[] = [];
    let slice = performance.now();
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") || !taskName.test(name.slice(0, -5))) continue;
      const id = name.slice(0, -5);
      if (performance.now() - slice > 5) {
        yield;
        if (this.directory("tasks") !== dir || this.stamp(dir) !== stamp) return;
        slice = performance.now();
      }
      try {
        const stat = lstatSync(path.join(dir, name), { bigint: true });
        requireInput(stat.isFile() && stat.nlink === 1n);
        const mark = [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join("/");
        const cached = this.files.get(id);
        const task = cached?.stamp === mark ? cached.task : readTask(dir, id);
        files.set(id, { stamp: mark, task });
        const changes = new Map<string, Change>();
        for (const change of task.changes) {
          const first = changes.get(change.file);
          changes.set(change.file, first ? { ...change, before: first.before } : change);
        }
        for (const change of changes.values()) rows.push({ task, change });
      } catch {
        issues.push(this.issue(id));
      }
    }
    rows.sort((a, b) => b.change.id - a.change.id);
    this.files = files;
    this.cached = { stamp, rows, issues };
  }
  private entries() {
    const work = this.scan();
    while (!work.next().done) {
      /* synchronous callers verify before writing */
    }
    return this.cached?.rows ?? [];
  }
  async page(before?: number, query?: string, matches?: Set<string>) {
    if (!this.loading) {
      const work = this.scan((!before && !query) || !!this.cached?.issues.length);
      this.loading = (async () => {
        while (!work.next().done) await yieldToApp();
      })().finally(() => {
        this.loading = undefined;
      });
    }
    await this.loading;
    return this.list(before, query, matches);
  }
  private verify(row: HistoryRow) {
    const dir = this.directory("tasks");
    requireInput(
      dir && JSON.stringify(readTask(dir, row.task.groupId)) === JSON.stringify(row.task),
      "History changed"
    );
  }
  private info(task: Task, change: Change): RevisionInfo {
    const { id, file, reason, action, created } = change;
    return {
      id,
      file,
      reason,
      action,
      created,
      groupId: task.groupId,
      goal: task.goal,
      sourceCount: task.sources.length,
      origin: task.origin,
      commits: task.commits,
      omitted: task.omitted,
      added: change.before === null,
      removed: change.after === null
    };
  }
  list(beforeId = Number.MAX_SAFE_INTEGER, query = "", matches = new Set<string>()) {
    requireInput(Number.isSafeInteger(beforeId) && beforeId > 0 && typeof query === "string" && query.length <= 3000);
    // Group before paging. A task may span multiple writes interleaved with another window.
    const groups = new Map<string, RevisionInfo[]>();
    for (const { task, change } of this.entries()) {
      if ((task.recording && recording.has(task.groupId)) || change.before === change.after) continue;
      let rows = groups.get(task.groupId);
      if (!rows) {
        rows = [];
        groups.set(task.groupId, rows);
      }
      rows.push(this.info(task, change));
    }
    const needle = query.trim().toLowerCase();
    const tasks = Array.from(groups.values()).filter(
      (rows) =>
        rows[0].id < beforeId &&
        rows.some((row) => !!row.file) &&
        (!needle ||
          matches.has(rows[0].groupId) ||
          rows[0].commits?.some((c) => c.includes(needle)) ||
          rows.some((row) => [row.file, row.goal, row.reason].some((value) => value.toLowerCase().includes(needle))))
    );
    const page = tasks.slice(0, 50);
    return {
      items: page.flat(),
      next: tasks.length > page.length ? page.at(-1)![0].id : null,
      issues: this.cached?.issues.map((v) => v.issue) ?? []
    };
  }
  // Pin only the selected net changes at authorization time. No subsequent
  // edits, chat messages, source paths or current versions enter this grant.
  sharedChanges(ids: number[]) {
    if (!ids.length) return [];
    const rows = this.entries();
    return ids.map((id) => {
      const row = rows.find((r) => r.change.id === id);
      requireInput(
        row && row.change.file && row.change.before !== row.change.after && !recording.has(row.task.groupId),
        "History changed"
      );
      this.verify(row);
      const { task, change } = row;
      return { info: this.info(task, change), read: (side: "before" | "after") => this.read(change[side]) };
    });
  }
  // The task-level memory preview must never load a representative file's reason or body.
  taskOutline(id: number, groupId: string) {
    const record = this.entries().find(({ task, change }) => task.groupId === groupId && change.id === id);
    requireInput(record, "Missing task");
    const { task } = record;
    const files = [...new Set(task.changes.filter((c) => c.file && c.before !== c.after).map((c) => c.file))];
    return { id, groupId, goal: task.goal, files };
  }
  get(id: number): Revision {
    requireInput(Number.isSafeInteger(id));
    const rows = this.entries();
    const row = rows.find((r) => r.change.id === id);
    requireInput(row, "Missing version");
    this.verify(row);
    const { task, change } = row;
    return {
      ...this.info(task, change),
      sources: task.sources,
      head: rows.find((r) => r.change.file === change.file)!.change.id,
      before: this.read(change.before),
      after:
        change.action === "reply"
          ? task.changes
              .filter((c) => c.action === "reply")
              .map((c) => this.read(c.after))
              .join("\n\n")
          : this.read(change.after)
    };
  }
  // Publish a whole verified turn at once. A no-op turn never creates a task.
  finish(
    task: Activity,
    changes: { file: string; before: string | null; after: string | null; identity: string | null }[] = []
  ) {
    requireInput(taskName.test(task.groupId));
    const dir = this.directory("tasks", changes.length > 0);
    if (!dir) return false;
    const target = path.join(dir, task.groupId + ".json");
    const exists = !!lstatSync(target, { throwIfNoEntry: false });
    if (!exists && !changes.length) return false;
    const rows = exists ? readTask(dir, task.groupId).changes : [];
    const created = Date.now();
    for (const { file, before, after, identity } of changes) {
      if (before === after) continue;
      lastId = Math.max(lastId + 1, created * 1000);
      rows.push({
        file,
        identity,
        action: before === null ? "create" : "edit",
        reason: "",
        id: lastId,
        created,
        before: this.put(before),
        after: this.put(after)
      });
    }
    const data = JSON.stringify({ ...task, recording: false, format: 1, changes: rows });
    requireInput(Buffer.byteLength(data) < limit);
    const tmp = path.join(dir, "." + randomUUID() + ".pending");
    writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
    renameSync(tmp, target);
    mirror(target, data);
    this.cached = undefined;
    return rows.some((row) => !!row.file);
  }
  // Prepare a complete manifest before the workspace write, then publish it with a single rename.
  begin(task: Activity, entry: Entry) {
    const groupId = task.groupId;
    requireInput(taskName.test(groupId));
    const dir = this.directory("tasks", true)!;
    const file = path.join(dir, groupId + ".json");
    const records: Task = lstatSync(file, { throwIfNoEntry: false })
      ? readTask(dir, groupId)
      : { ...task, format: 1, changes: [] };
    const created = Date.now();
    const id = Math.max(lastId + 1, created * 1000);
    lastId = id;
    const change = {
      ...entry,
      id,
      created,
      identity: null as string | null,
      before: this.put(entry.before),
      after: this.put(entry.after)
    };
    records.changes.push(change);
    const temp = path.join(dir, "." + randomUUID() + ".pending");
    const serialized = JSON.stringify(records);
    requireInput(Buffer.byteLength(serialized) < limit - 256);
    writeFileSync(temp, serialized, { flag: "wx", mode: 0o600 });
    return {
      cancel: () => {
        requireInput(this.directory("tasks") === dir);
        unlinkSync(temp);
      },
      commit: (identity: string | null) => {
        requireInput(this.directory("tasks") === dir);
        if (identity) {
          change.identity = identity;
          const ready = path.join(dir, "." + randomUUID() + ".ready");
          writeFileSync(ready, JSON.stringify(records), { flag: "wx", mode: 0o600 });
          renameSync(ready, temp);
        }
        // A concurrent publication must not be lost while a guarded write awaited I/O.
        if (lstatSync(file, { throwIfNoEntry: false })) {
          const latest = readTask(dir, groupId);
          latest.changes.push(change);
          const ready = path.join(dir, "." + randomUUID() + ".ready");
          writeFileSync(ready, JSON.stringify({ ...latest, ...task, changes: latest.changes }), {
            flag: "wx",
            mode: 0o600
          });
          renameSync(ready, temp);
        }
        const metadata = readRegular(temp, limit).toString("utf8");
        renameSync(temp, file);
        mirror(file, metadata);
        this.cached = undefined;
      }
    };
  }
  restore(request: RevisionRequest, live?: string) {
    const selected = this.get(request.id);
    requireInput(!this.cached?.issues.length, "Incomplete history");
    requireInput(selected.file && (request.side === "before" || request.side === "after"));
    requireInput(selected.head === request.head, "Version changed");
    let expected = selected.head === selected.id ? selected.after : this.get(selected.head).after;
    let next = selected[request.side];
    if (request.chunk !== undefined) {
      requireInput(
        request.side === "before" &&
          request.chunk &&
          selected.before !== null &&
          selected.after !== null &&
          expected !== null &&
          live !== undefined
      );
      expected = live;
      next = revertHunk(selected.before, selected.after, live, request.chunk);
    }
    requireInput(next !== null || selected.id === selected.head, "Newer changes exist");
    requireInput(next !== expected, "No change");
    return { file: selected.file, expected, next, task: { groupId: randomUUID(), goal: "", sources: [selected.file] } };
  }
  assertIdentity(file: string, target: string) {
    const current = this.entries().find((row) => row.change.file === file)?.change;
    requireInput(!this.cached?.issues.length, "Incomplete history");
    requireInput(current?.identity && current.identity === fileIdentity(target), "Note replaced");
  }
}
