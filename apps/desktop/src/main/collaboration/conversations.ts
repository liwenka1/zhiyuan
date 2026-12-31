import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile, unlink } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import type { Conversation, ConversationAction, ConversationSummary } from "@shared/collaboration";
import { fork, fromSnapshot, lookup, validId, withClient, type TurnKey } from "./codex-client";
import { requireInput } from "./notebook";

const compress = promisify(gzip),
  expand = promisify(gunzip);
export type SavedTurn = Omit<Conversation, "status"> & TurnKey & ConversationSummary & { deleted?: boolean };

// Keep conversation content and identifiers out of portable workspace files.
// A copied or edited project cannot nominate an arbitrary client thread to open.
export class Conversations {
  private static readonly updates = new Map<string, Promise<unknown>>();
  private readonly summaries = new Map<string, { stamp: string; value?: ConversationSummary }>();
  private directory: string;
  constructor(
    dataDirectory: string,
    private workspace: string
  ) {
    this.directory = path.join(dataDirectory, "collaboration", createHash("sha256").update(workspace).digest("hex"));
  }
  private file(groupId: string) {
    requireInput(validId(groupId));
    return path.join(this.directory, groupId + ".gz");
  }
  async save(record: SavedTurn, valid: () => boolean = () => true) {
    const dest = this.file(record.groupId);
    const body = JSON.stringify(record);
    requireInput(Buffer.byteLength(body) < 12 * 1024 * 1024 && validId(record.threadId) && validId(record.turnId));
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.directory, "." + randomUUID());
    try {
      const data = await compress(body);
      requireInput(valid());
      await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
      requireInput(valid());
      await rename(tmp, dest);
      this.summaries.delete(record.groupId);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }
  async read(groupId: string): Promise<SavedTurn> {
    const file = this.file(groupId);
    const stat = await lstat(file);
    requireInput(stat.isFile() && stat.size < 12 * 1024 * 1024);
    const data: SavedTurn = JSON.parse(
      (await expand(await readFile(file), { maxOutputLength: 12 * 1024 * 1024 })).toString()
    );
    requireInput(
      data.groupId === groupId &&
        typeof data.title === "string" &&
        Number.isSafeInteger(data.created) &&
        typeof data.starred === "boolean" &&
        validId(data.threadId) &&
        validId(data.turnId) &&
        Array.isArray(data.messages) &&
        data.messages.every((line) => ["user", "assistant"].includes(line.role) && typeof line.text === "string")
    );
    return data;
  }
  // Keep only titles in memory. Verify the file identity again for edits from other windows.
  private async summary(groupId: string, needle: string) {
    const stat = await lstat(this.file(groupId), { bigint: true });
    const stamp = [stat.ino, stat.ctimeNs, stat.size].join("/");
    const cached = this.summaries.get(groupId);
    if (cached?.stamp === stamp && !needle) return cached.value;
    const { created, title, starred, messages } = await this.read(groupId);
    const value = messages.length ? { groupId, created, title, starred } : undefined;
    this.summaries.set(groupId, { stamp, value });
    if (!needle || title.toLowerCase().includes(needle) || messages.some((m) => m.text.toLowerCase().includes(needle)))
      return value;
    return undefined;
  }
  async list(query: string, groups?: Set<string>) {
    requireInput(typeof query === "string" && query.length <= 3000);
    const needle = query.trim().toLowerCase();
    const results: ConversationSummary[] = [];
    const files = groups
      ? [...groups]
      : (await readdir(this.directory).catch(() => []))
          .filter((file) => file.endsWith(".gz") && validId(file.slice(0, -3)))
          .map((file) => file.slice(0, -3));
    for (let i = 0; i < files.length; i += 6) {
      await Promise.all(
        files.slice(i, i + 6).map(async (file) => {
          try {
            const value = await this.summary(file, needle);
            if (value) results.push(value);
          } catch {
            /* Independent local archives remain usable if one is damaged. */
          }
        })
      );
    }
    return results.sort((a, b) => Number(b.starred) - Number(a.starred) || b.created - a.created);
  }

  // A stale status check or star from another window must never bring back a deleted snapshot.
  private async update(groupId: string, valid: () => boolean, change: (current: SavedTurn) => void) {
    const key = this.file(groupId);
    const pending = Conversations.updates;
    const work = (pending.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const current = await this.read(groupId);
        requireInput(valid());
        change(current);
        await this.save(current, valid);
        return current;
      });
    pending.set(key, work);
    try {
      return await work;
    } finally {
      if (pending.get(key) === work) pending.delete(key);
    }
  }
  async act(
    groupId: string,
    action: ConversationAction,
    open: (id: string) => Promise<void>,
    valid: () => boolean,
    client = withClient
  ): Promise<Conversation> {
    let record = await this.read(groupId);
    let status: Conversation["status"] = record.deleted ? "deleted" : "unknown";
    const key = { threadId: record.threadId, turnId: record.turnId };
    requireInput(valid());
    if (action === "forget" || action === "star") {
      record = await this.update(groupId, valid, (current) => {
        if (action === "star") {
          requireInput(current.messages.length);
          current.starred = !current.starred;
        } else {
          current.messages = [];
          delete current.memory;
          current.starred = false;
          current.snapshot = "disabled";
          current.title = "";
        }
      });
    } else if (action === "snapshot") {
      const id = await client((request) => fromSnapshot(request, record.messages, this.workspace));
      requireInput(valid());
      await open(id);
    } else if (action === "fork" || action === "open") {
      requireInput(!record.deleted);
      const id = action === "fork" ? await client((request) => fork(request, key, this.workspace)) : record.threadId;
      requireInput(valid());
      await open(id);
    } else {
      requireInput(action === "check");
      if (!record.deleted) {
        try {
          const found = await client(
            (request) => lookup(request, key),
            (id) => {
              if (id === record.threadId) record.deleted = true;
            }
          );
          if (found?.turn.status === "completed") {
            status = found.thread.path?.split(/[/\\]/).includes("archived_sessions") ? "archived" : "available";
          }
        } catch {
          /* Missing, disconnected and permission denied are not proof of deletion. */
        }
        if (record.deleted) {
          status = "deleted";
          record = await this.update(groupId, valid, (current) => {
            current.deleted = true;
          });
        } else record = await this.read(groupId);
      }
    }
    requireInput(valid());
    const memory = record.memory;
    const safe =
      memory &&
      (memory.role === undefined || validId(memory.role)) &&
      Array.isArray(memory.entries) &&
      memory.entries.every((ref) => ref && validId(ref.id) && Number.isSafeInteger(ref.version) && ref.version > 0);
    return {
      status,
      snapshot: record.snapshot,
      messages: record.messages,
      starred: record.starred,
      ...(safe ? { memory } : {})
    };
  }
}
