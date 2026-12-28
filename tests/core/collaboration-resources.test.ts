import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SharedResources, onSampled, sampleWorkspace } from "../../apps/desktop/src/main/collaboration/resources";
import { validateScope } from "../../apps/desktop/src/main/collaboration/review";
import type { ShareNotes } from "@shared/collaboration";

describe("scoped collaboration resources", () => {
  let root: string;
  const doc: ShareNotes = { scope: "materials", folder: "", ids: [], documents: ["paper.pdf"], readOnly: true };
  const allowed = () => true;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "zy-inputs-"));
    writeFileSync(path.join(root, "paper.pdf"), "sample");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it("requires explicit grants even if files are in the same workspace", async () => {
    const noAccess = new SharedResources(root, { scope: "note", folder: "", ids: ["article.md"] }, vi.fn(), allowed);
    await expect(noAccess.read("context", {})).rejects.toThrow();
    await expect(noAccess.read("document", { ref: "d1" })).rejects.toThrow();
    expect(() => validateScope({ ...doc, documents: [] })).toThrow();
    expect(() => validateScope({ ...doc, documents: ["paper.pdf", "paper.pdf"] })).toThrow();
    expect(() => validateScope({ ...doc, documents: ["secret.md"] })).toThrow();
    expect(() => validateScope({ ...doc, documents: Array.from({ length: 33 }, (_, i) => i + ".pdf") })).toThrow();
    expect(() =>
      validateScope({ ...doc, scope: "selection", ids: ["a.md"], selection: { from: 0, text: "x" }, liveContext: true })
    ).toThrow();
    expect(() => validateScope(doc)).not.toThrow();
  });
  it("never samples paths chosen by callers or leaks another editor", async () => {
    const sample = vi.fn(async () => ({ file: "omitted.md", text: "private" }));
    const resources = new SharedResources(root, { ...doc, liveContext: true }, sample, allowed);
    await expect(resources.read("document", { ref: "../paper.pdf" })).rejects.toThrow();
    await expect(resources.read("document", { ref: "d1", count: 500 })).rejects.toThrow();
    expect(sample).not.toHaveBeenCalled();
    expect(await resources.read("context", { files: ["omitted.md"] })).toEqual({ inScope: false });
    expect(sample).toHaveBeenCalledWith({ kind: "context", files: [], documents: ["paper.pdf"], offset: 0 });
  });
  it("rejects stale references and path aliases", async () => {
    const file = path.join(root, "paper.pdf");
    linkSync(file, path.join(root, "hard.pdf"));
    symlinkSync(file, path.join(root, "soft.pdf"));
    for (const name of ["hard.pdf", "soft.pdf", "../paper.pdf", "hidden/../../paper.pdf", ".zhiyuan/secret.pdf"]) {
      expect(() => new SharedResources(root, { ...doc, documents: [name] }, vi.fn(), allowed)).toThrow();
    }
    rmSync(path.join(root, "hard.pdf"));
    const resources = new SharedResources(
      root,
      doc,
      async () => {
        writeFileSync(file, "replacement");
        return { text: "private" };
      },
      allowed
    );
    await expect(resources.read("document", { ref: "d1" })).rejects.toThrow();
    await expect(resources.read("document", { ref: "d1" })).rejects.toThrow();
  });
  it("discard responses after revocation and ignore samples from another renderer", async () => {
    const abort = new AbortController();
    const send = vi.fn();
    const sender = { send, isDestroyed: () => false } as unknown as Electron.WebContents;
    const reader = sampleWorkspace(sender, abort.signal);
    const resources = new SharedResources(root, doc, reader, () => !abort.signal.aborted);
    const call = resources.read("document", { ref: "d1" });
    const id = send.mock.calls[0][1];
    onSampled({ sender: {} } as Electron.IpcMainEvent, id, { text: "wrong" });
    onSampled({ sender } as Electron.IpcMainEvent, id, { text: "right" });
    expect(await call).toEqual({ file: "paper.pdf", ref: "d1", text: "right" });
    const pending = resources.read("document", { ref: "d1" });
    abort.abort();
    await expect(pending).rejects.toThrow();
  });
});
