import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { ConversationLine } from "@shared/collaboration";
import type { Patch } from "./project-evidence";
import { requireInput } from "./notebook";

export interface TurnKey {
  threadId: string;
  turnId: string;
}
export interface Invocation extends TurnKey {
  callId: string;
}
export const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
export function isInvocation(value: unknown): value is Invocation {
  const v = value as Partial<Invocation> | null;
  return (
    !!v &&
    validId(v.threadId) &&
    validId(v.turnId) &&
    typeof v.callId === "string" &&
    v.callId.length > 0 &&
    v.callId.length <= 256
  );
}
export type Item =
  | { type: "userMessage"; content: { type: string; text?: string }[] }
  | { type: "agentMessage"; text: string }
  | { type: "fileChange"; status: string; changes: Patch[] }
  | { type: "commandExecution"; status: string; command: string; aggregatedOutput?: string }
  | { type: "mcpToolCall"; id: string; server: string; tool: string; status: string; arguments?: { task?: string } };
export interface Turn {
  id: string;
  status: string;
  items: Item[];
  completedAt?: number | null;
}
type Page = { data: Turn[]; nextCursor?: string | null };
type Metadata = { thread: { id: string; cwd: string; path?: string | null } };
export type Request = <T>(method: string, params: Record<string, unknown>) => Promise<T>;

export function executable() {
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  const candidates = [
    path.join(homedir(), ".local", "bin", name),
    ...(process.platform === "darwin"
      ? [
          "/Applications/Codex.app/Contents/Resources/codex",
          "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
          "/opt/homebrew/bin/codex",
          "/usr/local/bin/codex"
        ]
      : []),
    ...(process.env.PATH ?? "")
      .split(path.delimiter)
      .filter((dir) => path.isAbsolute(dir))
      .map((dir) => path.join(dir, name))
  ];
  const found = candidates.find((file) => existsSync(file));
  requireInput(found, "Local client not found");
  return found;
}

// Short lived, local stdio only. No login, account, model or turn/start calls.
// Do not run commands from the workspace, user settings or saved conversations.
export async function withClient<T>(fn: (request: Request) => Promise<T>, deleted?: (id: string) => void) {
  const child = spawn(
    executable(),
    ["app-server", "--stdio", "-c", "analytics.enabled=false", "-c", "check_for_update_on_startup=false"],
    {
      cwd: homedir(),
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true
    }
  );
  const lines = createInterface({ input: child.stdout });
  let index = 0;
  let pending: { id: number; resolve: (v: unknown) => void; reject: (e: Error) => void } | undefined;
  let ended = false;
  function fail() {
    ended = true;
    pending?.reject(new Error("Local client unavailable"));
    pending = undefined;
  }
  const timer = setTimeout(() => {
    fail();
    child.kill();
  }, 18000);
  child.on("error", fail);
  child.stdin.on("error", fail);
  lines.on("close", fail);
  lines.on("line", (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.method === "thread/deleted" && validId(msg.params?.threadId)) deleted?.(msg.params.threadId);
      if (msg.method && msg.id !== undefined) {
        // Never grant approvals or service requests on behalf of the user.
        child.stdin.write(
          JSON.stringify({ id: msg.id, error: { code: -32601, message: "Unsupported request" } }) + "\n"
        );
      } else if (pending && msg.id === pending.id) {
        const call = pending;
        pending = undefined;
        if (msg.error) call.reject(new Error("Conversation action unavailable"));
        else call.resolve(msg.result);
      }
    } catch {
      fail();
    }
  });
  function send<R>(method: string, params: Record<string, unknown>) {
    return new Promise<R>((resolve, reject) => {
      requireInput(!ended && !pending);
      const id = ++index;
      pending = { id, resolve: (result) => resolve(result as R), reject };
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  try {
    await send("initialize", { clientInfo: { name: "zhiyuan", title: "Zhiyuan", version: "0.2.0" } });
    child.stdin.write('{"method":"initialized"}\n');
    return await fn(send);
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    // A just-created thread has one writer until this client exits. Opening
    // its URL earlier races the desktop client's resume request.
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        const kill = setTimeout(() => child.kill(), 1600);
        const limit = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 3200);
        child.once("exit", () => {
          clearTimeout(kill);
          clearTimeout(limit);
          resolve();
        });
      });
    }
  }
}

export async function lookup(request: Request, key: TurnKey) {
  requireInput(validId(key.threadId) && validId(key.turnId));
  const { thread } = await request<Metadata>("thread/read", { threadId: key.threadId });
  requireInput(thread.id === key.threadId);
  let cursor: string | undefined;
  do {
    const page: Page = await request("thread/turns/list", {
      threadId: key.threadId,
      sortDirection: "desc",
      itemsView: "full",
      limit: 8,
      cursor
    });
    const at = page.data.findIndex((t) => t.id === key.turnId);
    if (at !== -1) return { thread, turn: page.data[at], prefix: page.data.slice(at), cursor: page.nextCursor };
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return undefined;
}

export function redact(text: string) {
  return text
    .replace(/\b[a-f0-9]{48}\b/gi, "[redacted]")
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{16,}/g, "[redacted]")
    .replace(
      /(\b(?:bearer|password|api[_-]?key|access[_-]?token)(?:\s*[:=]\s*|\s+))(?:"[^"\n]*"|'[^'\n]*'|\S+)/gi,
      "$1[redacted]"
    );
}

// The desktop-generated envelope contains a temporary key and routing instructions,
// neither of which belongs in the user's archived request or in a new chat.
export function userText(text: string) {
  return text.replace(/^\$zhiyuan-notes (?:纸鸢协作任务|Zhiyuan task) [a-f0-9]{48}\r?\n[^\n]*\r?\n\r?\n/, "");
}

// Iterate only towards earlier messages. Never record commands, tool output, hidden
// context, reasoning, attachment data or messages later than the chosen boundary.
export async function snapshot(request: Request, found: NonNullable<Awaited<ReturnType<typeof lookup>>>) {
  const messages: ConversationLine[] = [];
  let bytes = 0,
    partial = false;
  let turns = found.prefix,
    cursor = found.cursor;
  outer: while (true) {
    for (const turn of turns) {
      for (const item of [...turn.items].reverse()) {
        if (item.type !== "userMessage" && item.type !== "agentMessage") continue;
        if (item.type === "userMessage" && item.content.some((c) => c.type !== "text")) partial = true;
        const raw =
          item.type === "userMessage"
            ? userText(
                item.content
                  .filter((c) => c.type === "text")
                  .map((c) => c.text)
                  .join("\n")
              )
            : item.text;
        if (!raw) continue;
        const text = redact(raw);
        if (text !== raw) partial = true;
        bytes += Buffer.byteLength(text);
        if (bytes > 4 * 1024 * 1024 || messages.length >= 4000) {
          partial = true;
          break outer;
        }
        messages.push({
          role: item.type === "userMessage" ? "user" : "assistant",
          text,
          target: turn.id === found.turn.id
        });
      }
    }
    if (!cursor) break;
    try {
      const page: Page = await request("thread/turns/list", {
        threadId: found.thread.id,
        sortDirection: "desc",
        itemsView: "full",
        limit: 8,
        cursor
      });
      turns = page.data;
      cursor = page.nextCursor;
    } catch {
      partial = true;
      break;
    }
  }
  return { messages: messages.reverse(), partial };
}
export async function fork(request: Request, key: TurnKey, workspace: string) {
  const found = await lookup(request, key);
  requireInput(found?.turn.status === "completed");
  const { thread } = await request<Metadata>("thread/fork", {
    threadId: key.threadId,
    lastTurnId: key.turnId,
    cwd: workspace,
    excludeTurns: true
  });
  requireInput(validId(thread.id) && thread.id !== key.threadId);
  // Never open a branch with later context if the client ignored the boundary.
  const branch = await request<Page>("thread/turns/list", {
    threadId: thread.id,
    sortDirection: "desc",
    itemsView: "full",
    limit: 1
  });
  requireInput(branch.data[0]?.id === key.turnId && branch.data[0].status === "completed");
  return thread.id;
}
export async function fromSnapshot(request: Request, messages: ConversationLine[], workspace: string) {
  requireInput(messages.length);
  const { thread } = await request<Metadata>("thread/start", { cwd: workspace, ephemeral: false });
  requireInput(validId(thread.id));
  const items = messages.map(({ role, text }) => ({
    type: "message",
    role,
    content: [{ type: role === "user" ? "input_text" : "output_text", text }]
  }));
  await request("thread/inject_items", { threadId: thread.id, items });
  return thread.id;
}
