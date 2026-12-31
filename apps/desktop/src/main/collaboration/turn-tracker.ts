import path from "node:path";
import { realpath } from "node:fs/promises";
import type { ShareNotes, ReviewSession, ConversationLine, Conversation } from "@shared/collaboration";
import { NoteHistory, activity, recording, type Activity } from "./history";
import { ProjectEvidence } from "./project-evidence";
import {
  lookup,
  snapshot,
  withClient,
  isInvocation,
  redact,
  userText,
  type Invocation,
  type Item
} from "./codex-client";
import { requireInput } from "./notebook";
import type { NoteReview } from "./review";
import { Conversations } from "./conversations";
import { WorkspaceGit } from "../git/repository";

interface Watching {
  ref: Invocation;
  task: Activity;
  calls: Map<string, string>;
  baseline?: Promise<ProjectEvidence | null>;
  timer?: ReturnType<typeof setTimeout>;
  attempts: number;
  failures: number;
  done: boolean;
  unavailable?: boolean;
  pending: number;
}

async function commitReceipts(items: Item[], root: string, files: string[], valid: () => boolean) {
  const hashes = new Set<string>();
  for (const item of items) {
    if (
      item.type !== "commandExecution" ||
      item.status !== "completed" ||
      !/(?:^|[;&|\n]\s*|(?:^|\s)-[a-z]*c\s+['"])git\s+commit(?:\s|$)/m.test(item.command)
    )
      continue;
    for (const hit of (item.aggregatedOutput ?? "").matchAll(/^\[[^\]\n]+ ([a-f0-9]{7,64})\] /gm)) hashes.add(hit[1]);
  }
  const git = new WorkspaceGit(root, valid);
  const linked = new Set<string>(),
    paths = new Set(files);
  for (const short of [...hashes].slice(0, 50)) {
    const full = await git.relatedCommit(short, paths).catch(() => undefined);
    if (full) linked.add(full);
  }
  return Array.from(linked);
}

// A share authorizes a bounded set of resources. One such share can be used by
// multiple threads, and every completed participating turn has its own group.
export class TurnTracker {
  private readonly turns = new Map<string, Watching>();
  private readonly history: NoteHistory;
  private readonly tasks = new Map<string, Activity>();
  private closed = false;
  private readonly additions = new Set<string>();
  constructor(
    private root: string,
    private share: ShareNotes,
    private review: NoteReview,
    private store: Conversations,
    private valid: () => boolean,
    private notify: () => void,
    private client = withClient
  ) {
    this.history = new NoteHistory(root);
  }
  group(id: string) {
    const group = this.tasks.get(id);
    requireInput(group);
    return group;
  }
  private signal(value: ReviewSession["tracking"]) {
    if (!this.closed && this.valid()) {
      this.review.tracking = value;
      this.notify();
    }
  }
  async dispatch(method: unknown, args: Record<string, unknown>, origin: unknown) {
    requireInput(!this.closed && this.valid() && typeof method === "string");
    // A read-only memory grant needs no turn sampling unless the user chose to archive it.
    if (this.share.scope !== "project" && this.share.readOnly && this.share.memory && !this.share.saveConversation)
      return this.review.call(method, args);
    if (!isInvocation(origin)) {
      const value = await this.review.call(method, args);
      if (this.share.scope === "project" || this.share.saveConversation) this.signal("unavailable");
      return value;
    }
    const key = origin.threadId + "/" + origin.turnId;
    let watch = this.turns.get(key);
    if (!watch) {
      requireInput(this.turns.size < 200 && [...this.turns.values()].filter((w) => !w.done).length < 8);
      const task: Activity = { ...activity(this.share), origin: "unverified", recording: true };
      if (this.share.scope === "project") task.sources = [];
      watch = { ref: origin, task, calls: new Map(), attempts: 0, failures: 0, done: false, pending: 0 };
      this.turns.set(key, watch);
      this.tasks.set(task.groupId, task);
      recording.add(task.groupId);
    }
    // Clients may not persist ephemeral turns. Losing attribution must never
    // cancel a valid grant, nor allow unverified project changes to be recorded.
    if (watch.unavailable) return this.review.call(method, args, watch.task.groupId);
    requireInput(!watch.done);
    watch.pending++;
    let result: unknown;
    try {
      result = await this.review.call(method, args, watch.task.groupId);
      watch.calls.set(origin.callId, "zhiyuan_" + method);
    } finally {
      watch.pending--;
      if (!watch.pending && !watch.calls.size) {
        this.finish(watch);
        this.turns.delete(key);
        this.tasks.delete(watch.task.groupId);
      }
    }
    if (this.share.scope === "project") {
      watch.baseline ??= ProjectEvidence.capture(
        this.root,
        [...this.share.ids, ...this.additions],
        this.share.includeNewFiles === true,
        this.valid
      ).catch(() => null);
      await watch.baseline;
    }
    if (!watch.attempts && !watch.timer) {
      this.signal("watching");
      this.schedule(watch);
    }
    return result;
  }
  private schedule(watch: Watching) {
    if (this.closed || watch.done) return;
    watch.timer = setTimeout(() => void this.poll(watch), Math.min(1000 * (1 + watch.attempts), 10000));
    watch.timer.unref();
  }
  private finish(watch: Watching) {
    if (watch.timer) clearTimeout(watch.timer);
    watch.done = true;
    watch.task.recording = false;
    recording.delete(watch.task.groupId);
    watch.baseline = undefined;
  }
  private async poll(watch: Watching) {
    if (this.closed || !this.valid()) return;
    watch.attempts++;
    try {
      const result = await this.client(async (request) => {
        const found = await lookup(request, watch.ref);
        if (!found || found.turn.status === "inProgress" || found.turn.completedAt === null) return;
        requireInput(!this.closed && this.valid());
        const { turn, thread } = found;
        const confirmed = turn.items.filter(
          (it) =>
            it.type === "mcpToolCall" &&
            it.status === "completed" &&
            it.server === "zhiyuan_notes" &&
            watch.calls.get(it.id) === it.tool &&
            it.arguments?.task === this.review.task
        );
        requireInput(confirmed.length, "No matching authorized call");
        const memory = confirmed.some((it) => it.type === "mcpToolCall" && it.tool === "zhiyuan_catalog")
          ? this.review.memoryTrace()
          : undefined;
        if (turn.status !== "completed") return null;
        let messages: ConversationLine[] = [],
          state: Conversation["snapshot"] = "disabled";
        if (this.share.saveConversation) {
          try {
            const saved = await snapshot(request, found);
            messages = saved.messages;
            state = !messages.length ? "missing" : saved.partial ? "partial" : "saved";
          } catch {
            state = "missing";
          }
        }
        return { turn, thread, messages, state, memory };
      });
      if (this.closed || !this.valid()) return;
      if (result === undefined) {
        this.schedule(watch);
        return;
      }
      if (!result) {
        this.finish(watch);
        this.signal("incomplete");
        return;
      }
      const { turn, thread, messages, state } = result;
      const task = watch.task;
      const project = await watch.baseline;
      const patches = turn.items.flatMap((item) =>
        item.type === "fileChange" && item.status === "completed" ? item.changes : []
      );
      const correctProject =
        project && path.isAbsolute(thread.cwd) && path.resolve(thread.cwd) === (await realpath(this.root));
      const { changes, omitted } =
        correctProject && project
          ? await project.verify(patches, this.valid)
          : { changes: [], omitted: this.share.scope === "project" ? patches.length : 0 };
      // A read-only project turn has no future review target. Without opt-in, do
      // not retain even a hidden mapping to its conversation on this device.
      if (this.share.scope === "project" && !changes.length && !this.share.saveConversation) {
        this.finish(watch);
        this.signal(!correctProject ? "unavailable" : omitted ? "uncertain" : "unchanged");
        return;
      }
      const commits = changes.length
        ? await commitReceipts(
            turn.items,
            this.root,
            changes.map((change) => change.file),
            this.valid
          )
        : [];
      if (this.closed || !this.valid()) return;
      const prompt = turn.items.find((item) => item.type === "userMessage");
      const title = redact(
        userText(
          prompt?.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join(" ") ?? ""
        )
      ).trim();
      const requested = title.includes("$zhiyuan-notes") ? this.share.goal : title;
      // Keep a reusable title for review without copying conversation text into the project.
      task.goal = redact(this.share.goal ?? "");
      task.origin = "codex";
      task.commits = commits;
      task.omitted = omitted;
      const stored = await this.store
        .save(
          {
            groupId: task.groupId,
            threadId: watch.ref.threadId,
            turnId: watch.ref.turnId,
            title: (this.share.saveConversation ? requested || task.goal : task.goal).slice(0, 3000),
            starred: false,
            created: Date.now(),
            messages,
            memory: result.memory,
            snapshot: state
          },
          () => !this.closed && this.valid()
        )
        .then(
          () => true,
          () => false
        );
      if (this.closed || !this.valid()) return;
      if (!stored) task.origin = "unverified";
      this.finish(watch);
      const written = this.history.finish(task, changes);
      if (this.share.includeNewFiles) {
        for (const change of changes) {
          if (change.after === null) this.additions.delete(change.file);
          else if (change.before === null && !this.share.ids.includes(change.file)) this.additions.add(change.file);
        }
      }
      if (!stored || state === "missing") this.signal("incomplete");
      else if (this.share.scope === "project" && !correctProject) this.signal("unavailable");
      else if (omitted) this.signal("uncertain");
      else this.signal(written ? "complete" : "unchanged");
    } catch {
      if (this.closed) return;
      if (!watch.done && ++watch.failures < 4) {
        this.schedule(watch);
        return;
      }
      if (!watch.done) watch.unavailable = true;
      this.finish(watch);
      this.signal("unavailable");
    }
  }
  close() {
    this.closed = true;
    for (const watch of this.turns.values()) this.finish(watch);
    this.turns.clear();
    this.tasks.clear();
  }
}
