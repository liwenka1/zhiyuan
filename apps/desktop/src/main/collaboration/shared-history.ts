import { createHash } from "node:crypto";
import { maxDiscussions, maxHistory, type ShareNotes } from "@shared/collaboration";
import { validId, redact } from "./codex-client";
import type { Conversations, SavedTurn } from "./conversations";
import type { NoteHistory } from "./history";
import { numberArg, requireInput } from "./notebook";

export function validateHistory(share: ShareNotes) {
  const a = share.historyIds ?? [],
    b = share.discussionIds ?? [];
  requireInput(
    Array.isArray(a) &&
      a.length <= maxHistory &&
      new Set(a).size === a.length &&
      a.every((id) => Number.isSafeInteger(id) && id > 0)
  );
  requireInput(Array.isArray(b) && b.length <= maxDiscussions && new Set(b).size === b.length && b.every(validId));
  requireInput(
    share.historyText === undefined || (typeof share.historyText === "boolean" && (!share.historyText || a.length > 0))
  );
}

function chunk(value: string | null, offset: number) {
  return {
    text: value === null ? null : value.slice(offset, offset + 16000),
    next: value && offset + 16000 < value.length ? offset + 16000 : null
  };
}

function discussion(turn: SavedTurn) {
  requireInput(turn.messages.length && (turn.snapshot === "saved" || turn.snapshot === "partial"));
  const text = turn.messages.map((m) => m.role + (m.target ? " *" : "") + "\n" + redact(m.text)).join("\n\n");
  const title = redact(turn.title);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([turn.created, title, text]))
    .digest("hex");
  return { text, title, fingerprint };
}

// A reference is local to one grant. Sharing a change never implicitly
// shares its discussion. Messages are re-read to respect local deletion.
export class SharedHistory {
  private records: ReturnType<NoteHistory["sharedChanges"]>;
  private chats = new Map<string, string>();
  constructor(
    private share: ShareNotes,
    history: NoteHistory,
    private store: Pick<Conversations, "read">
  ) {
    validateHistory(share);
    this.records = history.sharedChanges(share.historyIds ?? []);
    requireInput(!this.records.some((row) => /^wiki\//i.test(row.info.file)));
  }

  async prepare() {
    for (const id of this.share.discussionIds ?? []) {
      this.chats.set(id, discussion(await this.store.read(id)).fingerprint);
    }
  }
  async labels() {
    const discussions: string[] = [];
    for (const id of this.chats.keys()) {
      const entry = await this.currentChat(id).catch(() => undefined);
      if (entry) discussions.push(entry.title || new Date(entry.created).toISOString());
    }
    return { changes: this.records.map(({ info }) => ({ file: info.file, created: info.created })), discussions };
  }
  catalog() {
    return { changes: this.records.length, fileText: !!this.share.historyText, discussions: this.chats.size };
  }
  private async currentChat(id: string) {
    const turn = await this.store.read(id);
    const data = discussion(turn);
    requireInput(this.chats.get(id) === data.fingerprint, "Discussion changed");
    return { title: data.title, text: data.text, created: turn.created, partial: turn.snapshot === "partial" };
  }

  async read(args: Record<string, unknown>) {
    requireInput(this.records.length || this.chats.size, "History not shared");
    const offset = numberArg(args.offset, 0, 0);
    const ids = Array.from(this.chats.keys());
    if (args.ref !== undefined) {
      const fileIndex = this.records.findIndex((_, i) => "h" + (i + 1) === args.ref);
      if (fileIndex >= 0) {
        const part = args.part;
        requireInput(
          this.share.historyText && (part === "before" || part === "after"),
          "File text not shared or invalid side"
        );
        return { ref: args.ref, part, ...chunk(this.records[fileIndex].read(part), offset) };
      }
      const id = ids.find((_, i) => "c" + (i + 1) === args.ref);
      requireInput(id && args.part === "messages", "Discussion not shared");
      const data = await this.currentChat(id);
      return { ref: args.ref, part: "messages", partial: data.partial, ...chunk(data.text, offset) };
    }
    const query = args.query ?? "";
    requireInput(!args.part && typeof query === "string" && query.length <= 500);
    const needle = query.trim().toLowerCase();
    const matches = (value: string) => value.toLowerCase().includes(needle);
    const items: Record<string, unknown>[] = [];
    const tasks = new Map<string, string>();
    function task(id: string) {
      if (!tasks.has(id)) tasks.set(id, "t" + (tasks.size + 1));
      return tasks.get(id);
    }
    for (const [i, { info }] of this.records.entries()) {
      const { file, created, action, added, removed, groupId } = info;
      const goal = redact(info.goal),
        reason = redact(info.reason);
      const group = task(groupId);
      if (![file, goal, reason].some(matches)) continue;
      items.push({
        ref: "h" + (i + 1),
        group,
        file,
        created,
        action,
        goal: goal.slice(0, 3000),
        reason: reason.slice(0, 3000),
        added,
        removed
      });
    }
    for (const [i, id] of ids.entries()) {
      const data = await this.currentChat(id).catch(() => undefined);
      if (!data) continue;
      const group = task(id);
      const pos = needle ? data.text.toLowerCase().indexOf(needle) : -1;
      if (!matches(data.title) && pos < 0) continue;
      items.push({
        ref: "c" + (i + 1),
        group,
        title: data.title.slice(0, 3000),
        created: data.created,
        partial: data.partial,
        excerpt: pos < 0 ? undefined : data.text.slice(Math.max(0, pos - 80), pos + 180)
      });
    }
    items.sort((a, b) => Number(b.created) - Number(a.created));
    return { items: items.slice(offset, offset + 10), next: offset + 10 < items.length ? offset + 10 : null };
  }
}
