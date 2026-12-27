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
  async save(record: SavedTurn) {
    const dest = this.file(record.groupId);
    const body = JSON.stringify(record);
    requireInput(Buffer.byteLength(body) < 12 * 1024 * 1024 && validId(record.threadId) && validId(record.turnId));
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.directory, "." + randomUUID());
    await writeFile(tmp, await compress(body), { flag: "wx", mode: 0o600 });
    try {
      await rename(tmp, dest);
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
        validId(data.threadId) &&
        validId(data.turnId) &&
        Array.isArray(data.messages) &&
        data.messages.every((line) => ["user", "assistant"].includes(line.role) && typeof line.text === "string")
    );
    return data;
  }
  async list(query: string) {
    requireInput(typeof query === "string" && query.length <= 3000);
    const needle = query.trim().toLowerCase();
    const results: ConversationSummary[] = [];
    const files = (await readdir(this.directory).catch(() => [])).filter(
      (file) => file.endsWith(".gz") && validId(file.slice(0, -3))
    );
    for (let i = 0; i < files.length; i += 6) {
      await Promise.all(
        files.slice(i, i + 6).map(async (file) => {
          try {
            const { groupId, created, title, starred, messages } = await this.read(file.slice(0, -3));
            if (
              messages.length &&
              (!needle ||
                title.toLowerCase().includes(needle) ||
                messages.some((m) => m.text.toLowerCase().includes(needle)))
            )
              results.push({ groupId, created, title, starred });
          } catch {
            /* Independent local archives remain usable if one is damaged. */
          }
        })
      );
    }
    return results.sort((a, b) => Number(b.starred) - Number(a.starred) || b.created - a.created);
  }

  async act(
    groupId: string,
    action: ConversationAction,
    open: (id: string) => Promise<void>,
    valid: () => boolean,
    client = withClient
  ): Promise<Conversation> {
    const record = await this.read(groupId);
    let status: Conversation["status"] = record.deleted ? "deleted" : "unknown";
    const key = { threadId: record.threadId, turnId: record.turnId };
    requireInput(valid());
    if (action === "forget") {
      record.messages = [];
      record.starred = false;
      record.snapshot = "disabled";
      record.title = "";
      await this.save(record);
    } else if (action === "star") {
      requireInput(record.messages.length);
      record.starred = !record.starred;
      await this.save(record);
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
          await this.save(record);
        }
      }
    }
    requireInput(valid());
    return { status, snapshot: record.snapshot, messages: record.messages, starred: record.starred };
  }
}
