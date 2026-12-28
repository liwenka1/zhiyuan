import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcResultDTO, WorkspaceImportResult } from "../../apps/desktop/src/shared";
import { RENDERER_URL, trustedIpcEvent } from "./helpers/trusted-ipc-event";

type ImportHandler = (
  event: Electron.IpcMainInvokeEvent,
  sourcePaths: string[],
  targetDir: string
) => Promise<IpcResultDTO<WorkspaceImportResult>>;

const { handlers, caller } = vi.hoisted(() => ({
  handlers: new Map<string, ImportHandler>(),
  caller: { workspacePath: "", scannedWorkspacePath: "", workspaceRevision: 0 }
}));

vi.mock("electron", () => ({
  ipcMain: { on: vi.fn(), handle: (channel: string, handler: ImportHandler) => handlers.set(channel, handler) },
  shell: {},
  BrowserWindow: { fromWebContents: () => ({ id: 1 }) },
  dialog: {},
  app: { getFileIcon: vi.fn(async () => "icon") }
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
import * as exclusiveRename from "../../apps/desktop/src/main/file-system/exclusive-rename";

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

  it("numbers a dropped attachment when the original name belongs to a link", async () => {
    const original = path.join(sourceDir, "cover.png");
    await writeFile(original, "original");
    await symlink(sourceDir, path.join(workspace, "cover.png"), process.platform === "win32" ? "junction" : "dir");
    expect(await importFiles([original])).toMatchObject({
      ok: true,
      value: { importedCount: 1, attachmentIds: ["cover (1).png"] }
    });
    expect(await readFile(path.join(workspace, "cover (1).png"), "utf8")).toBe("original");
    expect(await realpath(path.join(workspace, "cover.png"))).toBe(sourceDir);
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

  it("preserves whole Unicode characters without touching companion pictures when a long note collides", async () => {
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
    expect(await readFile(path.join(workspace, savedName), "utf8")).toBe("![cover](cover.png)");
    expect((await readdir(workspace)).sort()).toEqual([name, savedName].sort());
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
    await writeFile(source, "new note");
    const copy = fs.promises.copyFile;
    const writes = vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(async (sourcePath, target, mode) => {
      // Simulate a concurrent writer winning after the name was checked, while this copy is in flight.
      await writeFile(original, "original");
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
      writeFile(path.join(sourceDir, "run.exe"), "unsupported")
    ]);
    vi.spyOn(fs.promises, "copyFile").mockImplementation((source, target, mode) => {
      if (source === blocked) return Promise.reject(new Error("Copy failed"));
      return copy(source, target, mode);
    });
    const result = await importFiles([
      path.join(sourceDir, "run.exe"),
      path.join(sourceDir, ".hidden.md"),
      path.join(sourceDir, "CON.md"),
      path.join(sourceDir, "missing.md"),
      path.join(sourceDir, "photo.png"),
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
          { fileName: "run.exe", reason: "unsupportedType" },
          { fileName: ".hidden.md", reason: "hiddenFile" },
          { fileName: "CON.md", reason: "invalidName" },
          { fileName: "missing.md", reason: "sourceUnavailable" },
          { fileName: "photo.png", reason: "sourceUnavailable" },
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

  it("copies only dropped items, including attachments dropped later, without rewriting the original Markdown", async () => {
    const source = path.join(sourceDir, "guide.md");
    const body = '\uFEFF![cover](./封面.png)\r\n<img src="missing.png">\r\n[PDF](guide.pdf)\r\n';
    const image = path.join(sourceDir, "封面.png");
    const pdf = path.join(sourceDir, "guide.pdf");
    const bytes = Buffer.from([0x00, 0xff, 0x81]);
    await writeFile(source, body);
    await writeFile(image, bytes);
    await writeFile(pdf, "PDF");
    expect(await importFiles([source])).toMatchObject({ ok: true, value: { importedCount: 1, skippedCount: 0 } });
    expect(await readdir(workspace)).toEqual(["guide.md"]);
    expect(await importFiles([image, pdf])).toMatchObject({ ok: true, value: { importedCount: 2, skippedCount: 0 } });
    expect(await readFile(path.join(workspace, "guide.md"), "utf8")).toBe(body);
    expect(await readFile(path.join(workspace, "封面.png"))).toEqual(bytes);
    expect(await readFile(path.join(workspace, "guide.pdf"), "utf8")).toBe("PDF");
    expect(await readdir(workspace)).not.toContain("assets");
  });

  it("keeps mixed drops and concurrent same-name files byte-identical and distinct", async () => {
    const cover = path.join(sourceDir, "cover.png");
    const note = path.join(sourceDir, "n.md");
    await writeFile(note, "![](cover.png)");
    await writeFile(cover, "photo");
    await writeFile(path.join(workspace, "cover.png"), "old");
    const results = await Promise.all([importFiles([note, cover]), importFiles([cover])]);
    expect(results.every((result) => result.ok && !result.value.skippedCount)).toBe(true);
    for (const name of ["cover (1).png", "cover (2).png"]) {
      expect(await readFile(path.join(workspace, name), "utf8")).toBe("photo");
    }
    expect(await readFile(path.join(workspace, "cover.png"), "utf8")).toBe("old");
    expect(await readFile(path.join(workspace, "n.md"), "utf8")).toBe("![](cover.png)");
  });

  it("preserves dropped folders including empty subfolders, skipping links, ignored directories and unsupported files", async () => {
    await mkdir(path.join(workspace, "source"));
    await mkdir(path.join(sourceDir, "images"));
    await mkdir(path.join(sourceDir, "empty"));
    await mkdir(path.join(sourceDir, "node_modules"));
    await writeFile(path.join(sourceDir, "images", "封面.png"), "image");
    await writeFile(path.join(sourceDir, "guide.md"), "![](images/封面.png)");
    await writeFile(path.join(sourceDir, ".hidden.md"), "hidden");
    await writeFile(path.join(sourceDir, "run.exe"), "unsupported");
    await symlink(root, path.join(sourceDir, "alias"), process.platform === "win32" ? "junction" : "dir");
    const copy = path.join(workspace, "source (1)");
    const result = await importFiles([sourceDir]);
    expect(result).toMatchObject({
      ok: true,
      value: {
        importedCount: 2,
        skippedCount: 2,
        importedFolders: [copy],
        renamedFiles: [{ originalName: "source", savedName: "source (1)" }],
        importedPaths: expect.arrayContaining([path.join(copy, "guide.md"), path.join(copy, "images", "封面.png")])
      }
    });
    expect((await readdir(copy)).sort()).toEqual(["empty", "guide.md", "images"]);
    expect(await readFile(path.join(copy, "images", "封面.png"), "utf8")).toBe("image");
    expect(await readFile(path.join(copy, "guide.md"), "utf8")).toBe("![](images/封面.png)");
    expect(await readdir(path.join(workspace, "source"))).toEqual([]);
  });

  it("keeps both trees when a concurrent import takes the destination at the last moment", async () => {
    const destination = path.join(workspace, "source");
    const other = path.join(destination, "image.png");
    await writeFile(path.join(sourceDir, "image.png"), "new");
    const rename = exclusiveRename.renameExclusive;
    vi.spyOn(exclusiveRename, "renameExclusive").mockImplementationOnce(async (from, to) => {
      await mkdir(destination);
      await writeFile(other, "concurrent");
      await rename(from, to);
    });
    expect(await importFiles([sourceDir])).toMatchObject({
      ok: true,
      value: { importedCount: 1, importedFolders: [destination + " (1)"] }
    });
    expect(await readFile(other, "utf8")).toBe("concurrent");
    expect(await readFile(path.join(destination + " (1)", "image.png"), "utf8")).toBe("new");
    expect((await readdir(workspace)).sort()).toEqual(["source", "source (1)"]);
  });

  it("does not recursively import a parent or leave a half-copied directory on failure", async () => {
    expect(await importFiles([root])).toMatchObject({ ok: true, value: { importedCount: 0, skippedCount: 1 } });
    await writeFile(path.join(sourceDir, "note.md"), "body");
    vi.spyOn(fs.promises, "copyFile").mockRejectedValueOnce(new Error("Disk full"));
    expect(await importFiles([sourceDir])).toMatchObject({ ok: true, value: { importedCount: 0, skippedCount: 1 } });
    expect(await readdir(workspace)).toEqual([]);
  });

  it("aborts a directory copy when a workspace switch starts and cleans up staging", async () => {
    await writeFile(path.join(sourceDir, "image.png"), "photo");
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(async (source, target, mode) => {
      await copy(source, target, mode);
      caller.workspaceRevision += 1;
    });
    expect((await importFiles([sourceDir])).ok).toBe(false);
    expect(await readdir(workspace)).toEqual([]);
  });

  it("reports direct attachment IDs in drop order with the actual collision names and existing paths", async () => {
    const existing = path.join(workspace, "docs", "file.pdf");
    await mkdir(path.dirname(existing));
    await writeFile(existing, "PDF");
    const image = path.join(sourceDir, "image.png");
    await writeFile(image, "new");
    await writeFile(path.join(workspace, "image.png"), "old");
    expect(await importFiles([image, existing])).toMatchObject({
      ok: true,
      value: {
        attachmentIds: ["image (1).png", "docs/file.pdf"],
        importedPaths: [path.join(workspace, "image (1).png")],
        alreadyInWorkspaceCount: 1
      }
    });
  });

  it("does not import through a redirected subfolder or into an ignored directory", async () => {
    const source = path.join(sourceDir, "photo.png");
    const archive = path.join(workspace, "Archive");
    const ignored = path.join(workspace, ".git");
    const alias = path.join(workspace, "redirected");
    await Promise.all([writeFile(source, "original"), mkdir(archive), mkdir(ignored)]);
    await symlink(archive, alias, process.platform === "win32" ? "junction" : "dir");
    for (const target of [alias, ignored]) {
      expect((await handlers.get("workspace:importMarkdownFiles")!(event, [source], target)).ok).toBe(false);
      expect(await readdir(target)).toEqual([]);
    }
  });

  it("allows single and mixed drag-out only when every entry is a supported workspace file", async () => {
    const startDrag = vi.fn();
    const drag = handlers.get("workspace:startDragOut") as unknown as (
      event: unknown,
      paths: string | string[]
    ) => Promise<IpcResultDTO<void>>;
    const sender = trustedIpcEvent({ startDrag });
    const image = path.join(workspace, "image.jpg");
    const note = path.join(workspace, "article.md");
    const outside = path.join(sourceDir, "outside.jpg");
    const script = path.join(workspace, "run.exe");
    const hidden = path.join(workspace, ".private", "data.json");
    await mkdir(path.dirname(hidden));
    for (const p of [image, note, outside, script, hidden]) await writeFile(p, "data");
    expect((await drag(sender, image)).ok).toBe(true);
    expect(startDrag).toHaveBeenLastCalledWith({ file: image, icon: "icon" });
    expect((await drag(sender, [note, image])).ok).toBe(true);
    expect(startDrag).toHaveBeenLastCalledWith({ file: note, files: [note, image], icon: "icon" });
    for (const path of [script, outside, workspace, hidden]) expect((await drag(sender, [image, path])).ok).toBe(false);
    expect(startDrag).toHaveBeenCalledTimes(2);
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
