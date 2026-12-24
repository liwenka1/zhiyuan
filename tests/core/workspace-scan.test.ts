import fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: class BrowserWindow {},
  dialog: { showOpenDialog: vi.fn() }
}));

vi.mock("../../apps/desktop/src/main/config", () => ({
  configManager: {
    addRecentWorkspace: vi.fn()
  }
}));

import { workspaceManager } from "../../apps/desktop/src/main/workspace";
import { MAX_WORKSPACE_DEPTH } from "../../apps/desktop/src/main/workspace/policy";

describe("workspace scanning", () => {
  let workspacePath: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "zhiyuan-workspace-scan-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(workspacePath, { recursive: true, force: true });
  });

  it("lists all folders and counts descendants while keeping each file in its own parent", async () => {
    await mkdir(path.join(workspacePath, "1129", "drafts"), { recursive: true });
    await mkdir(path.join(workspacePath, "1129", "assets"));
    await mkdir(path.join(workspacePath, "empty"));
    await mkdir(path.join(workspacePath, "node_modules", "dependency"), { recursive: true });
    await mkdir(path.join(workspacePath, "dist"), { recursive: true });
    await mkdir(path.join(workspacePath, ".hidden"), { recursive: true });
    await writeFile(path.join(workspacePath, "root.md"), "root");
    await writeFile(path.join(workspacePath, "1129", "top.md"), "top");
    const nestedPath = path.join(workspacePath, "1129", "drafts", "nested.md");
    await writeFile(nestedPath, "nested");
    await writeFile(path.join(workspacePath, "1129", "assets", "cover.png"), "image");
    await writeFile(path.join(workspacePath, "node_modules", "dependency", "ignored.md"), "ignored");
    await writeFile(path.join(workspacePath, "dist", "ignored.md"), "ignored");
    await writeFile(path.join(workspacePath, ".hidden", "ignored.md"), "ignored");

    const result = await workspaceManager.scanWorkspace(workspacePath);

    expect(result.notes.sort((a, b) => a.id.localeCompare(b.id))).toMatchObject([
      { id: "1129/assets/cover.png", title: "cover.png", folderId: "1129/assets", content: "" },
      { id: "1129/drafts/nested.md", filePath: nestedPath, folderId: "1129/drafts" },
      { id: "1129/top.md", folderId: "1129" },
      { id: "root.md", folderId: null }
    ]);
    expect(result.folders.sort((a, b) => a.id.localeCompare(b.id))).toMatchObject([
      { id: "1129", name: "1129", noteCount: 2 },
      { id: "1129/assets", name: "assets", noteCount: 0 },
      { id: "1129/drafts", name: "drafts", noteCount: 1 },
      { id: "empty", name: "empty", noteCount: 0 }
    ]);
  });

  it("indexes unopened Markdown without reading bodies, including genuine empty files", async () => {
    await mkdir(path.join(workspacePath, "drafts"));
    await writeFile(path.join(workspacePath, "drafts", "plan.md"), "京都");
    await writeFile(path.join(workspacePath, "empty.md"), "");
    await writeFile(path.join(workspacePath, "image.png"), "binary");
    const read = vi.spyOn(fs.promises, "readFile");
    const initial = await workspaceManager.scanWorkspace(workspacePath, new Set());
    expect(read).not.toHaveBeenCalled();
    const lookup = new Map(initial.notes.map((note) => [note.id, note]));
    expect(lookup.get("drafts/plan.md")).toMatchObject({
      title: "plan",
      folderId: "drafts",
      content: "",
      deferred: { bytes: 6 }
    });
    expect(lookup.get("empty.md")?.deferred).toEqual({ bytes: 0 });
    expect(lookup.get("image.png")?.deferred).toBeUndefined();
    const refreshed = await workspaceManager.scanWorkspace(workspacePath, new Set(["drafts/plan.md"]));
    expect(read).toHaveBeenCalledTimes(1);
    expect(refreshed.notes.find((n) => n.id === "drafts/plan.md")?.content).toBe("京都");
    expect(refreshed.notes.find((n) => n.id === "empty.md")?.deferred).toEqual({ bytes: 0 });
  });

  it("treats .markdown as a note and lazily indexes text, tables and code", async () => {
    const ids = [
      "guide.MARKDOWN",
      "memo.txt",
      "page.mdx",
      "app.tsx",
      "run.js",
      "data.csv",
      "site.html",
      "a.yaml",
      "b.json",
      "c.xml"
    ];
    for (const id of ids) await writeFile(path.join(workspacePath, id), "正文 " + id);
    const initial = await workspaceManager.scanWorkspace(workspacePath, new Set());
    expect(initial.notes).toHaveLength(ids.length);
    for (const item of initial.notes) {
      expect(item.content).toBe("");
      expect(item.deferred?.bytes).toBeGreaterThan(0);
      expect(item.title).toBe(item.id === "guide.MARKDOWN" ? "guide" : item.id);
    }
    expect(await workspaceManager.readSearchBatch(await fs.promises.realpath(workspacePath), ids)).toEqual(
      ids.map((id) => "正文 " + id)
    );
  });

  it("indexes supported attachments without decoding them or including hidden and executable files", async () => {
    const files = ["图.PNG", "audio.mp3", "video.WeBM", "report.pdf", "data.xlsx", "data.7z"];
    for (const name of [...files, ".hidden.jpg", "run.exe", "run.bin"]) {
      await writeFile(path.join(workspacePath, name), Buffer.from([0xff, 0, 0x80]));
    }
    const read = vi.spyOn(fs.promises, "readFile");
    try {
      const result = await workspaceManager.scanWorkspace(workspacePath);
      expect(result.notes.map((file) => file.fileName).sort()).toEqual(files.sort());
      expect(result.notes.every((file) => file.content === "" && file.title === file.fileName)).toBe(true);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it("does not follow a folder redirected between discovery and descent", async () => {
    const folder = path.join(workspacePath, "media");
    const outside = await mkdtemp(path.join(os.tmpdir(), "zhiyuan-outside-scan-"));
    try {
      await mkdir(folder);
      await writeFile(path.join(outside, "private.md"), "private note");
      await writeFile(path.join(outside, "private.png"), "private image");
      const list = fs.promises.readdir;
      vi.spyOn(fs.promises, "readdir").mockImplementationOnce(async (directory, options) => {
        const entries = await list(directory, options);
        await rm(folder, { recursive: true });
        await fs.promises.symlink(outside, folder, process.platform === "win32" ? "junction" : "dir");
        return entries;
      });
      const read = vi.spyOn(fs.promises, "readFile");
      expect(await workspaceManager.scanWorkspace(workspacePath)).toEqual({ folders: [], notes: [] });
      expect(read).not.toHaveBeenCalled();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("rejects files replaced by links after listing", async () => {
    const target = path.join(workspacePath, ".private");
    await writeFile(target, "private");
    for (const name of ["note.md", "poster.png"]) {
      const file = path.join(workspacePath, name);
      await fs.promises.symlink(target, file);
      expect(await workspaceManager.loadNote(file, null, workspacePath)).toBeNull();
    }
  });

  it("stops recursive discovery at the configured depth", async () => {
    let directoryPath = workspacePath;
    const segments: string[] = [];
    for (let index = 0; index < MAX_WORKSPACE_DEPTH + 2; index += 1) {
      const segment = `level-${index}`;
      segments.push(segment);
      directoryPath = path.join(directoryPath, segment);
      await mkdir(directoryPath);
    }
    await writeFile(path.join(directoryPath, "too-deep.md"), "too deep");
    const deepestNote = [...segments.slice(0, MAX_WORKSPACE_DEPTH), "deepest.md"];
    await writeFile(path.join(workspacePath, ...deepestNote), "deepest");

    const result = await workspaceManager.scanWorkspace(workspacePath);

    expect(result.folders).toHaveLength(MAX_WORKSPACE_DEPTH);
    expect(result.folders.every((folder) => folder.noteCount === 1)).toBe(true);
    expect(result.notes).toMatchObject([{ id: deepestNote.join("/"), folderId: deepestNote.slice(0, -1).join("/") }]);
  });

  it("invalidates cached Markdown after replacement with a same-size, same-time file", async () => {
    const note = path.join(workspacePath, "article.md");
    const replacement = path.join(workspacePath, ".replacement");
    const time = new Date("2026-01-01T00:00:00Z");
    await writeFile(note, "old");
    await utimes(note, time, time);
    expect((await workspaceManager.scanWorkspace(workspacePath)).notes[0].content).toBe("old");
    await writeFile(replacement, "new");
    await utimes(replacement, time, time);
    await fs.promises.rename(replacement, note);
    expect((await workspaceManager.scanWorkspace(workspacePath)).notes[0].content).toBe("new");
  });

  it("reuses unchanged note content from the scan cache", async () => {
    const notePath = path.join(workspacePath, "cached.md");
    await writeFile(notePath, "cached content");
    const readFileSpy = vi.spyOn(fs.promises, "readFile");

    try {
      await workspaceManager.scanWorkspace(workspacePath);
      await workspaceManager.scanWorkspace(workspacePath);

      expect(readFileSpy).toHaveBeenCalledTimes(1);

      await writeFile(notePath, "updated content");
      const now = new Date(Date.now() + 2_000);
      await utimes(notePath, now, now);
      await workspaceManager.scanWorkspace(workspacePath);

      expect(readFileSpy).toHaveBeenCalledTimes(2);
    } finally {
      readFileSpy.mockRestore();
    }
  });
});
