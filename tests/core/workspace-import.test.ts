import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcResultDTO, MarkdownImportResult } from "../../apps/desktop/src/shared";
import { RENDERER_URL, trustedIpcEvent } from "./helpers/trusted-ipc-event";

type ImportHandler = (
  event: Electron.IpcMainInvokeEvent,
  sourcePaths: string[],
  targetDir: string
) => Promise<IpcResultDTO<MarkdownImportResult>>;

const { handlers, caller } = vi.hoisted(() => ({
  handlers: new Map<string, ImportHandler>(),
  caller: { workspacePath: "", scannedWorkspacePath: "", workspaceRevision: 0 }
}));

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: ImportHandler) => handlers.set(channel, handler) },
  shell: {},
  BrowserWindow: { fromWebContents: () => ({ id: 1 }) },
  dialog: {},
  app: {}
}));
vi.mock("../../apps/desktop/src/main/window-manager", () => ({
  windowManager: {
    getEntryByWebContents: () => ({ ...caller, rendererUrl: RENDERER_URL }),
    getEntryById: () => caller
  }
}));
vi.mock("../../apps/desktop/src/main/config", () => ({ configManager: {} }));
vi.mock("../../apps/desktop/src/main/file-watcher", () => ({ fileWatcherManager: {} }));
vi.mock("../../apps/desktop/src/main/ipc/watcher-handler", () => ({ registerWatcherHandlers: vi.fn() }));

import { registerWorkspaceHandlers } from "../../apps/desktop/src/main/ipc/workspace-handler";
import { workspaceManager } from "../../apps/desktop/src/main/workspace";

beforeAll(() => registerWorkspaceHandlers());

describe("Markdown file import remains discoverable", () => {
  let root: string;
  let sourceDir: string;
  let workspace: string;
  const event = trustedIpcEvent({}) as unknown as Electron.IpcMainInvokeEvent;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), "zhiyuan-markdown-import-")));
    sourceDir = path.join(root, "source");
    workspace = path.join(root, "workspace");
    await Promise.all([mkdir(sourceDir), mkdir(workspace)]);
    caller.workspacePath = workspace;
    caller.scannedWorkspacePath = workspace;
    caller.workspaceRevision = 1;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  function importFiles(sources: string[]) {
    return handlers.get("workspace:importMarkdownFiles")!(event, sources, workspace);
  }

  it("skips a hidden Markdown file instead of reporting an invisible copy as imported", async () => {
    const source = path.join(sourceDir, ".draft.md");
    await writeFile(source, "hidden draft body");

    expect(await importFiles([source])).toEqual({
      ok: true,
      value: {
        importedCount: 0,
        skippedCount: 1,
        alreadyInWorkspaceCount: 0,
        importedPaths: [],
        renamedFiles: [],
        skippedFiles: [{ fileName: ".draft.md", reason: "hiddenFile" }]
      }
    });
    expect(await readdir(workspace)).toEqual([]);
    expect((await workspaceManager.scanWorkspace(workspace)).notes).toEqual([]);
    expect(await readFile(source, "utf8")).toBe("hidden draft body");
  });

  it("imports valid Chinese and uppercase-extension files while counting hidden entries as skipped", async () => {
    const hidden = path.join(sourceDir, ".draft.md");
    const visible = path.join(sourceDir, "中文笔记.MD");
    await Promise.all([writeFile(hidden, "hidden"), writeFile(visible, "visible body")]);

    expect(await importFiles([hidden, visible])).toEqual({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 1,
        alreadyInWorkspaceCount: 0,
        importedPaths: [path.join(workspace, "中文笔记.MD")],
        renamedFiles: [],
        skippedFiles: [{ fileName: ".draft.md", reason: "hiddenFile" }]
      }
    });
    expect((await workspaceManager.scanWorkspace(workspace)).notes).toEqual([
      expect.objectContaining({ id: "中文笔记.MD", content: "visible body" })
    ]);
  });

  it("keeps collision naming and both existing and imported contents intact", async () => {
    const source = path.join(sourceDir, "笔记.MD");
    const original = path.join(workspace, "笔记.MD");
    const imported = path.join(workspace, "笔记 (1).MD");
    await Promise.all([writeFile(source, "new body"), writeFile(original, "existing body")]);

    expect(await importFiles([source])).toEqual({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 0,
        alreadyInWorkspaceCount: 0,
        importedPaths: [imported],
        renamedFiles: [{ originalName: "笔记.MD", savedName: "笔记 (1).MD" }],
        skippedFiles: []
      }
    });
    expect(await readFile(original, "utf8")).toBe("existing body");
    expect(await readFile(imported, "utf8")).toBe("new body");
    expect((await workspaceManager.scanWorkspace(workspace)).notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "笔记.MD", content: "existing body" }),
        expect.objectContaining({ id: "笔记 (1).MD", content: "new body" })
      ])
    );
  });

  it("retries when another import wins the same destination between candidate selection and copy", async () => {
    const source = path.join(sourceDir, "note.md");
    const original = path.join(workspace, "note.md");
    const retry = path.join(workspace, "note (1).md");
    await writeFile(source, "imported body");
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(async (sourcePath, destination, mode) => {
      await writeFile(original, "concurrent writer");
      return copy(sourcePath, destination, mode);
    });

    expect(await importFiles([source])).toMatchObject({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 0,
        importedPaths: [retry],
        renamedFiles: [{ originalName: "note.md", savedName: "note (1).md" }]
      }
    });
    expect(await Promise.all([readFile(original, "utf8"), readFile(retry, "utf8")])).toEqual([
      "concurrent writer",
      "imported body"
    ]);
  });

  it("fits a two-digit collision suffix on a 255-byte note name without replacing any earlier copy", async () => {
    const name = "n".repeat(252) + ".MD";
    const source = path.join(sourceDir, name);
    await writeFile(source, "new plain note");
    const existing = [name, ...Array.from({ length: 9 }, (_, i) => "n".repeat(248) + ` (${i + 1}).MD`)];
    for (const prior of existing) await writeFile(path.join(workspace, prior), "earlier copy");
    const savedName = "n".repeat(247) + " (10).MD";

    expect(await importFiles([source])).toMatchObject({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 0,
        renamedFiles: [{ originalName: name, savedName }],
        importedPaths: [path.join(workspace, savedName)]
      }
    });
    expect(await readFile(path.join(workspace, savedName), "utf8")).toBe("new plain note");
    for (const prior of existing) expect(await readFile(path.join(workspace, prior), "utf8")).toBe("earlier copy");
  });

  it("preserves whole Unicode characters and imports the companion picture when a long note collides", async () => {
    const prefix = "图".repeat(81) + "😀";
    const name = prefix + "📌.md";
    const source = path.join(sourceDir, name);
    const savedName = prefix + " (1).md";
    await writeFile(path.join(workspace, name), "old note");
    await writeFile(source, "![cover](cover.png)");
    await writeFile(path.join(sourceDir, "cover.png"), "new picture");

    expect(await importFiles([source])).toMatchObject({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 0,
        renamedFiles: [{ originalName: name, savedName }],
        importedPaths: [path.join(workspace, savedName)]
      }
    });
    expect(await readFile(path.join(workspace, name), "utf8")).toBe("old note");
    expect(await readFile(path.join(workspace, savedName), "utf8")).toBe("![cover](./assets/cover.png)");
    expect(await readFile(path.join(workspace, "assets", "cover.png"), "utf8")).toBe("new picture");
  });

  it("keeps the completed copy and stops the batch when a switch starts with the old workspace still bound", async () => {
    const first = path.join(sourceDir, "first.md");
    const second = path.join(sourceDir, "second.md");
    await Promise.all([writeFile(first, "first"), writeFile(second, "second")]);
    const copy = fs.promises.copyFile;
    const writes = vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(async (source, target, mode) => {
      await copy(source, target, mode);
      caller.workspaceRevision += 1;
    });

    const result = await importFiles([first, second]);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(await readdir(workspace)).toEqual(["first.md"]);
    expect(await readFile(path.join(workspace, "first.md"), "utf8")).toBe("first");
  });

  it("stops before the first write when the workspace changes during source lookup", async () => {
    const source = path.join(sourceDir, "note.md");
    await writeFile(source, "new note");
    const resolvePath = fs.promises.realpath;
    vi.spyOn(fs.promises, "realpath").mockImplementationOnce(async (filePath) => {
      const resolved = await resolvePath(filePath);
      caller.workspaceRevision += 1;
      return resolved;
    });
    const writes = vi.spyOn(fs.promises, "copyFile");

    expect((await importFiles([source])).ok).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    expect(await readdir(workspace)).toEqual([]);
  });

  it("stops before retrying a colliding name if the workspace changes during the copy attempt", async () => {
    const source = path.join(sourceDir, "note.md");
    const original = path.join(workspace, "note.md");
    await Promise.all([writeFile(source, "new note"), writeFile(original, "original")]);
    const copy = fs.promises.copyFile;
    const writes = vi.spyOn(fs.promises, "copyFile").mockImplementationOnce((sourcePath, target, mode) => {
      caller.workspaceRevision += 1;
      return copy(sourcePath, target, mode);
    });

    const result = await importFiles([source]);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(await readdir(workspace)).toEqual(["note.md"]);
    expect(await readFile(original, "utf8")).toBe("original");
  });

  it("reports the saved name for each collision in a batch from different directories", async () => {
    const otherSourceDir = path.join(root, "other-source");
    const destination = path.join(workspace, "Archive");
    await Promise.all([mkdir(otherSourceDir), mkdir(destination)]);
    const first = path.join(sourceDir, "周报.MD");
    const second = path.join(otherSourceDir, "周报.MD");
    const numbered = path.join(sourceDir, "附录 (1).md");
    const hidden = path.join(sourceDir, ".draft.md");
    await Promise.all([
      writeFile(path.join(destination, "周报.MD"), "original"),
      writeFile(path.join(destination, "周报 (1).MD"), "earlier copy"),
      writeFile(first, "first drop"),
      writeFile(second, "second drop"),
      writeFile(numbered, "already numbered"),
      writeFile(hidden, "hidden")
    ]);

    const result = await handlers.get("workspace:importMarkdownFiles")!(
      event,
      [first, hidden, numbered, second],
      destination
    );
    expect(result).toEqual({
      ok: true,
      value: {
        importedCount: 3,
        skippedCount: 1,
        alreadyInWorkspaceCount: 0,
        importedPaths: ["周报 (2).MD", "附录 (1).md", "周报 (3).MD"].map((name) => path.join(destination, name)),
        renamedFiles: [
          { originalName: "周报.MD", savedName: "周报 (2).MD" },
          { originalName: "周报.MD", savedName: "周报 (3).MD" }
        ],
        skippedFiles: [{ fileName: ".draft.md", reason: "hiddenFile" }]
      }
    });
    const savedNames = ["周报.MD", "周报 (1).MD", "周报 (2).MD", "周报 (3).MD", "附录 (1).md"];
    expect(await Promise.all(savedNames.map((name) => readFile(path.join(destination, name), "utf8")))).toEqual([
      "original",
      "earlier copy",
      "first drop",
      "second drop",
      "already numbered"
    ]);
  });

  it("returns paths relative to the workspace alias used by the renderer", async () => {
    const alias = path.join(root, "alias");
    await symlink(workspace, alias, process.platform === "win32" ? "junction" : "dir");
    const source = path.join(sourceDir, "note.md");
    await writeFile(source, "imported body");
    caller.scannedWorkspacePath = alias;

    expect(await handlers.get("workspace:importMarkdownFiles")!(event, [source], alias)).toMatchObject({
      ok: true,
      value: { importedPaths: [path.join(alias, "note.md")] }
    });
    expect(await readFile(path.join(workspace, "note.md"), "utf8")).toBe("imported body");
  });

  it("returns the scanned IDs of same-named existing notes dropped on a different folder through a workspace alias", async () => {
    const alias = path.join(root, "workspace-alias");
    await symlink(workspace, alias, process.platform === "win32" ? "junction" : "dir");
    caller.scannedWorkspacePath = alias;
    const destination = path.join(alias, "Inbox");
    const nested = path.join(workspace, "Archive", "2026");
    await Promise.all([mkdir(destination), mkdir(nested, { recursive: true })]);
    const rootNote = path.join(alias, "already.md");
    const nestedNote = path.join(nested, "already.md");
    await Promise.all([writeFile(rootNote, "root note"), writeFile(nestedNote, "archived note")]);

    expect(await handlers.get("workspace:importMarkdownFiles")!(event, [rootNote, nestedNote], destination)).toEqual({
      ok: true,
      value: {
        importedCount: 0,
        skippedCount: 2,
        alreadyInWorkspaceCount: 2,
        importedPaths: [],
        renamedFiles: [],
        skippedFiles: [
          { fileName: "already.md", reason: "alreadyInWorkspace", existingNoteId: "already.md" },
          { fileName: "already.md", reason: "alreadyInWorkspace", existingNoteId: "Archive/2026/already.md" }
        ]
      }
    });
    expect(await readdir(destination)).toEqual([]);
    const { notes } = await workspaceManager.scanWorkspace(alias);
    expect(notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "already.md", content: "root note" }),
        expect.objectContaining({ id: "Archive/2026/already.md", content: "archived note" })
      ])
    );
  });

  it("reports each skip reason and continues after an individual copy fails", async () => {
    const copy = fs.promises.copyFile;
    const blocked = path.join(sourceDir, "blocked.md");
    const valid = path.join(sourceDir, "valid.md");
    await Promise.all([
      writeFile(blocked, "blocked"),
      writeFile(valid, "import me"),
      mkdir(path.join(sourceDir, "folder.md"))
    ]);
    vi.spyOn(fs.promises, "copyFile").mockImplementation((source, target, mode) => {
      if (source === blocked) return Promise.reject(new Error("Copy failed"));
      return copy(source, target, mode);
    });
    const result = await importFiles([
      path.join(sourceDir, "photo.png"),
      path.join(sourceDir, ".hidden.md"),
      path.join(sourceDir, "CON.md"),
      path.join(sourceDir, "missing.md"),
      path.join(sourceDir, "folder.md"),
      blocked,
      valid
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 6,
        alreadyInWorkspaceCount: 0,
        importedPaths: [path.join(workspace, "valid.md")],
        renamedFiles: [],
        skippedFiles: [
          { fileName: "photo.png", reason: "unsupportedType" },
          { fileName: ".hidden.md", reason: "hiddenFile" },
          { fileName: "CON.md", reason: "invalidName" },
          { fileName: "missing.md", reason: "sourceUnavailable" },
          { fileName: "folder.md", reason: "sourceUnavailable" },
          { fileName: "blocked.md", reason: "copyFailed" }
        ]
      }
    });
    expect(await readFile(path.join(workspace, "valid.md"), "utf8")).toBe("import me");
    expect(await readdir(workspace)).toEqual(["valid.md"]);
  });

  it("does not recreate a drop destination that has been removed", async () => {
    const targetDir = path.join(workspace, "removed");
    const source = path.join(sourceDir, "note.md");
    await writeFile(source, "dropped content");
    await mkdir(targetDir);
    await rm(targetDir, { recursive: true });
    expect(await handlers.get("workspace:importMarkdownFiles")!(event, [source], targetDir)).toMatchObject({
      ok: false
    });
    expect(await readdir(workspace)).toEqual([]);
  });

  it("keeps images portable after removing the source, preserves Markdown formatting and reports missing images", async () => {
    const source = path.join(sourceDir, "guide.md");
    const destination = path.join(workspace, "Archive");
    const assets = path.join(destination, "assets");
    await Promise.all([mkdir(path.join(sourceDir, "images")), mkdir(assets, { recursive: true })]);
    const body = [
      "\uFEFF# Guide",
      '![cover](<images/封面 图.png?size=2#detail> "title")',
      "![again][COVER]",
      "",
      "[cover]: images/%E5%B0%81%E9%9D%A2%20%E5%9B%BE.png 'reference title'",
      "",
      "![missing](missing.png)",
      "[ordinary link](other.png)",
      "~~~markdown",
      "![example](example.png)",
      "~~~",
      "![online](https://example.org/remote.png)",
      ""
    ].join("\r\n");
    await Promise.all([
      writeFile(source, body),
      writeFile(path.join(sourceDir, "images", "封面 图.png"), "external image"),
      writeFile(path.join(assets, "封面 图.png"), "original image"),
      writeFile(path.join(destination, "guide.md"), "original note")
    ]);
    const result = await handlers.get("workspace:importMarkdownFiles")!(event, [source], destination);
    expect(result).toMatchObject({
      ok: true,
      value: {
        importedCount: 1,
        skippedCount: 0,
        unavailableImages: [{ noteName: "guide (1).md", imagePath: "missing.png" }]
      }
    });
    expect(await readFile(source, "utf8")).toBe(body);
    await rm(sourceDir, { recursive: true });
    const savedUrl = "./assets/%E5%B0%81%E9%9D%A2%20%E5%9B%BE%20%281%29.png";
    expect(await readFile(path.join(destination, "guide (1).md"), "utf8")).toBe(
      body
        .replace("<images/封面 图.png?size=2#detail>", savedUrl + "?size=2#detail")
        .replace("images/%E5%B0%81%E9%9D%A2%20%E5%9B%BE.png", savedUrl)
    );
    expect(await readFile(path.join(assets, "封面 图 (1).png"), "utf8")).toBe("external image");
    expect(await readFile(path.join(assets, "封面 图.png"), "utf8")).toBe("original image");
    expect(await readdir(assets)).toHaveLength(2);
    expect(await readFile(path.join(destination, "guide.md"), "utf8")).toBe("original note");
  });

  it("copies images from HTML src attributes and preserves example code and other attributes", async () => {
    const note = path.join(sourceDir, "gallery.md");
    const original = [
      "<div>\r\n  <IMG alt='Cover' SRC = 'A&amp;B.png?x=1&amp;y=2#top'>\r\n</div>",
      "",
      '> <div>\r\n>   <img alt="nested"\r\n>     src="A&amp;B.png">\r\n> </div>',
      "",
      "- Gallery\r\n\r\n  <div>\r\n    <img src=A&amp;B.png>\r\n  </div>",
      "",
      "~~~html",
      '<img src="example.png">',
      "~~~"
    ].join("\r\n");
    await writeFile(note, original);
    await writeFile(path.join(sourceDir, "A&B.png"), "image");
    const result = await importFiles([note]);
    expect(result).toMatchObject({ ok: true, value: { importedCount: 1, skippedCount: 0 } });
    if (result.ok) expect(result.value.unavailableImages).toBeUndefined();
    expect(await readFile(path.join(workspace, "gallery.md"), "utf8")).toBe(
      original.replaceAll("A&amp;B.png", "./assets/A%26B.png")
    );
    expect(await readFile(path.join(workspace, "assets", "A&B.png"), "utf8")).toBe("image");
  });

  it("keeps different same-named pictures distinct across concurrent drops", async () => {
    const other = path.join(root, "other");
    await mkdir(other);
    const sources = [sourceDir, other].map((dir) => path.join(dir, "note.md"));
    for (const source of sources) {
      await writeFile(source, "![cover](cover.png)");
      await writeFile(path.join(path.dirname(source), "cover.png"), source);
    }
    const results = await Promise.all(sources.map((source) => importFiles([source])));
    for (const [index, result] of results.entries()) {
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error.message);
      const note = await readFile(result.value.importedPaths[0], "utf8");
      const url = note.match(/^!\[cover\]\((.*)\)$/)![1];
      expect(await readFile(path.resolve(workspace, decodeURIComponent(url)), "utf8")).toBe(sources[index]);
    }
  });

  it("fits the collision suffix when a picture already uses the maximum filename length", async () => {
    const fileName = "x".repeat(251) + ".png";
    await mkdir(path.join(workspace, "assets"));
    await writeFile(path.join(workspace, "assets", fileName), "original");
    await writeFile(path.join(sourceDir, fileName), "new");
    const source = path.join(sourceDir, "long.md");
    await writeFile(source, "![cover](" + fileName + ")");
    expect(await importFiles([source])).toMatchObject({ ok: true, value: { importedCount: 1 } });
    const url = (await readFile(path.join(workspace, "long.md"), "utf8")).match(/^!\[cover\]\((.*)\)$/)![1];
    expect(await readFile(path.resolve(workspace, decodeURIComponent(url)), "utf8")).toBe("new");
    expect(await readFile(path.join(workspace, "assets", fileName), "utf8")).toBe("original");
  });

  it("includes only images inside the source directory and leaves a linked destination alone", async () => {
    const note = path.join(sourceDir, "notes.md");
    await writeFile(path.join(root, "outside.png"), "outside");
    await symlink(path.join(root, "outside.png"), path.join(sourceDir, "alias.png"));
    await symlink(root, path.join(workspace, "assets"));
    await writeFile(path.join(sourceDir, "valid.png"), "inside");
    await writeFile(note, "![up](../outside.png) ![alias](alias.png) ![valid](valid.png)");
    const result = await importFiles([note]);
    expect(result).toMatchObject({
      ok: true,
      value: {
        importedCount: 1,
        unavailableImages: [
          { noteName: "notes.md", imagePath: "../outside.png" },
          { noteName: "notes.md", imagePath: "alias.png" }
        ]
      }
    });
    expect(await readdir(root)).not.toContain("valid.png");
    expect(await readFile(path.join(workspace, "assets (1)", "valid.png"), "utf8")).toBe("inside");
  });

  it("stops during image copying and removes only the attachments of the unfinished note", async () => {
    const note = path.join(sourceDir, "notes.md");
    await writeFile(note, "![first](first.png) ![second](second.png)");
    await Promise.all(["first.png", "second.png"].map((name) => writeFile(path.join(sourceDir, name), name)));
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, "copyFile").mockImplementation(async (source, target, mode) => {
      await copy(source, target, mode);
      if (source === path.join(sourceDir, "first.png")) caller.workspaceRevision += 1;
    });
    expect((await importFiles([note])).ok).toBe(false);
    expect(await readdir(workspace)).toEqual([]);
  });

  it("rolls back private and published copies when the note cannot be saved, preserving other writers' files", async () => {
    const note = path.join(sourceDir, "story.md");
    const assets = path.join(workspace, "assets");
    await mkdir(assets);
    await writeFile(path.join(assets, "existing.png"), "original");
    await writeFile(note, "![one](one.png) ![two](two.png)");
    await Promise.all(["one.png", "two.png"].map((name) => writeFile(path.join(sourceDir, name), name)));
    const link = fs.promises.link;
    vi.spyOn(fs.promises, "link").mockImplementation(async (staged, target) => {
      if (target !== path.join(workspace, "story.md")) return link(staged, target);
      await writeFile(path.join(assets, "two.png"), "edited by another writer");
      throw Object.assign(new Error("Disk full"), { code: "ENOSPC" });
    });
    expect(await importFiles([note])).toMatchObject({
      ok: true,
      value: { importedCount: 0, skippedFiles: [{ fileName: "story.md", reason: "copyFailed" }] }
    });
    expect(await readdir(workspace)).toEqual(["assets"]);
    expect((await readdir(assets)).sort()).toEqual(["existing.png", "two.png"]);
    expect(await readFile(path.join(assets, "two.png"), "utf8")).toBe("edited by another writer");
  });

  it("allows note titles that only have a special meaning as directory names", async () => {
    const source = path.join(sourceDir, "dist.md");
    await writeFile(source, "a normal note");

    expect(await importFiles([source])).toMatchObject({
      ok: true,
      value: { importedCount: 1, skippedCount: 0 }
    });
    expect((await workspaceManager.scanWorkspace(workspace)).notes).toEqual([
      expect.objectContaining({ id: "dist.md", content: "a normal note" })
    ]);
  });
});
