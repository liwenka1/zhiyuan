import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchContent, type ContentBatch, type ContentReply } from "@/components/app/content-search";
import { createSearchSession } from "@/components/app/use-content-search";
import type { Note } from "@/types";

vi.mock("@/ipc", () => ({ workspaceIpc: {} }));
vi.mock("@/stores/use-workspace-store", () => ({ useWorkspaceStore: vi.fn() }));

class TestWorker {
  static current: TestWorker;
  onmessage?: (event: { data: ContentReply }) => void;
  onerror?: () => void;
  cache = new Map<string, string>();
  terminate = vi.fn();

  constructor() {
    TestWorker.current = this;
  }
  postMessage(batch: ContentBatch) {
    const data = searchContent(batch, this.cache);
    queueMicrotask(() => this.onmessage?.({ data }));
  }
}

type Session = ReturnType<typeof createSearchSession>;
type Result = Parameters<Parameters<Session["search"]>[4]>[0];
const note = (id: string, bytes = 8): Note => ({ id, title: id, content: "", deferred: { bytes } });

describe("deferred Markdown search", () => {
  let session: Session;
  let next = 0;
  beforeEach(() => {
    vi.stubGlobal("Worker", TestWorker);
    session = createSearchSession();
  });
  afterEach(() => {
    session.dispose();
    vi.unstubAllGlobals();
  });

  function run(notes: Note[], read: Parameters<Session["search"]>[3], query = "京都") {
    const updates: Result[] = [];
    return new Promise<Result[]>((resolve) => {
      session.search(++next, query, notes, read, (result) => {
        updates.push(result);
        if (result.complete) resolve(updates);
      });
    });
  }

  it("streams early hits, skips attachments and reports missing files without mistaking empty notes for failures", async () => {
    const notes = Array.from({ length: 258 }, (_, index) => note(index + ".md"));
    const read = vi.fn(async (ids: string[]) =>
      ids.map((id) => (id === "0.md" || id === "257.md" ? "京都" : id === "256.md" ? null : ""))
    );
    const updates = await run([note("pic.png"), ...notes], read);
    expect(read.mock.calls.map(([ids]) => ids.length)).toEqual([256, 2]);
    expect(updates).toMatchObject([
      { complete: false, unreadable: 0, matches: [{ id: "0.md" }] },
      { complete: true, unreadable: 1, matches: [{ id: "0.md" }, { id: "257.md" }] }
    ]);
    expect(notes[0].content).toBe("");
  });

  it("reuses only unchanged bodies and replaces a cached file with the current draft or a new scan", async () => {
    const file = note("plan.md");
    const read = vi.fn(async () => ["京都"]);
    expect((await run([file], read))[0].matches).toHaveLength(1);
    expect((await run([file], read, "京"))[0].matches).toHaveLength(1);
    const draft = { ...file, deferred: undefined, content: "奈良" };
    expect((await run([draft], read))[0].matches).toHaveLength(0);
    expect((await run([draft], read, "奈良"))[0].matches).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await run([note(file.id)], read))[0].matches).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(2);
    await run([], read);
    expect(TestWorker.current.cache.size).toBe(0);
  });

  it("discards late disk reads after a new search starts", async () => {
    let finish!: (texts: string[]) => void;
    const delayed = new Promise<string[]>((resolve) => {
      finish = resolve;
    });
    const stale = vi.fn();
    const file = note("plan.md");
    session.search(++next, "旧", [file], () => delayed, stale);
    await run([file], async () => ["京都"]);
    finish(["旧"]);
    await delayed;
    await Promise.resolve();
    expect(stale).not.toHaveBeenCalled();
    expect(TestWorker.current.cache.get(file.id)).toBe("京都");
  });

  it("restarts once on worker failure during an in-flight read", async () => {
    let finish!: (texts: string[]) => void;
    const delayed = new Promise<string[]>((resolve) => {
      finish = resolve;
    });
    const read = vi.fn(async () => ["京都"]).mockReturnValueOnce(delayed);
    const results = run([note("plan.md")], read);
    TestWorker.current.onerror?.();
    finish(["旧"]);
    expect(await results).toMatchObject([{ matches: [{ match: "京都" }], complete: true }]);
    expect(TestWorker.current.terminate).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("respects the byte budget and still searches later batches after a read error", async () => {
    const read = vi.fn(async () => ["京都"]).mockRejectedValueOnce(new Error("unavailable"));
    const results = await run([note("large.md", 512 * 1024), note("small.md")], read);
    expect(results).toMatchObject([{ unreadable: 1, matches: [{ id: "small.md" }], complete: true }]);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
