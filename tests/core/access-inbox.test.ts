import { describe, it, expect, vi, afterEach } from "vitest";
import { AccessInbox } from "../../apps/desktop/src/main/collaboration/inbox";
import { NoteReview } from "../../apps/desktop/src/main/collaboration/review";

const a = "a".repeat(64),
  b = "b".repeat(64);
const target = () => ({ windowId: 31, changed: vi.fn(), valid: () => true });
afterEach(() => vi.useRealTimers());
describe("connection-bound access inbox", () => {
  it("does not reveal names, grants or pending requests across clients and windows", () => {
    const inbox = new AccessInbox(target);
    const { ticket } = inbox.dispatch("request", { goal: "One" }, a);
    const second = inbox.dispatch("request", { goal: "Two" }, b);
    expect(inbox.list(74)).toEqual([]);
    expect(inbox.list(31)).toHaveLength(2);
    expect(inbox.dispatch("request", { goal: "Retry" }, a).ticket).toBe(ticket);
    expect(() => inbox.approve(74, ticket!, "hidden", () => true)).toThrow();
    expect(inbox.dispatch("wait", { ticket }, b)).toEqual({ state: "unavailable" });
    expect(inbox.dispatch("wait", { ticket }, a)).toEqual({ state: "pending", ticket });
    let valid = true;
    inbox.approve(31, ticket!, "key", () => valid);
    expect(inbox.dispatch("wait", { ticket }, b)).toEqual({ state: "unavailable" });
    expect(inbox.dispatch("wait", { ticket }, a)).toEqual({ state: "approved", task: "key" });
    expect(() => inbox.approve(31, ticket!, "duplicate", () => true)).toThrow();
    valid = false;
    expect(inbox.dispatch("wait", { ticket }, a)).toEqual({ state: "unavailable" });
    inbox.deny(31, second.ticket!);
    expect(inbox.dispatch("wait", { ticket: second.ticket }, b)).toEqual({ state: "unavailable" });
  });
  it("invalidates requests on expiry, workspace switch and disconnect", () => {
    vi.useFakeTimers();
    let workspace = 0;
    const inbox = new AccessInbox(() => {
      const revision = workspace;
      return { ...target(), valid: () => revision === workspace };
    });
    for (const expire of [() => workspace++, () => vi.advanceTimersByTime(300001), () => inbox.clear()]) {
      const { ticket } = inbox.dispatch("request", { goal: "One" }, a);
      expire();
      expect(inbox.list(31)).toEqual([]);
      expect(() => inbox.approve(31, ticket!, "late", () => true)).toThrow();
    }
    expect(() => inbox.dispatch("request", { goal: " " }, a)).toThrow();
    expect(() => inbox.dispatch("request", { goal: "hello" }, undefined)).toThrow();
  });
  it("limits read-only notes to answers, even with valid refs", () => {
    const r = new NoteReview({ ids: ["draft.md"], scope: "note", folder: "", readOnly: true }, () => {});
    r.add("draft.md", "Original");
    for (const method of ["create", "edit", "draft"])
      expect(() => r.call(method, { ref: "n1", version: 1, name: "x.md", text: "X" })).toThrow("Read-only");
    expect(r.call("reply", { text: "Answer" })).toMatchObject({ state: "received" });
    r.close();
  });
});
