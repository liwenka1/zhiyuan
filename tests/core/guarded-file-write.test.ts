import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { IpcResultDTO } from "../../apps/desktop/src/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type WriteHandler = (
  event: Electron.IpcMainInvokeEvent,
  filePath: string,
  content?: string,
  expectedContent?: string,
  existingFileMessage?: string
) => Promise<IpcResultDTO<{ mtime: number }>>;

const { handlers, caller, saveDialog, showMessageBox } = vi.hoisted(() => ({
  handlers: new Map<string, WriteHandler>(),
  saveDialog: vi.fn(),
  showMessageBox: vi.fn(),
  caller: {
    workspacePath: "",
    workspaceRevision: 1,
    scannedWorkspacePath: "",
    rendererUrl: "file:///index.html",
    window: { webContents: {} as object }
  }
}));

vi.mock("../../apps/desktop/src/main/workspace/open-with", () => ({
  openWith: vi.fn(async (_win: unknown, validate: () => string) => {
    validate();
  })
}));
vi.mock("electron", () => ({
  ipcMain: { on: vi.fn(), handle: (channel: string, handler: WriteHandler) => handlers.set(channel, handler) },
  shell: { trashItem: vi.fn(), openPath: vi.fn(async () => "") },
  BrowserWindow: { fromWebContents: () => ({ id: 1 }) },
  dialog: { showSaveDialog: saveDialog, showMessageBox },
  app: { getPath: () => os.tmpdir() }
}));
vi.mock("../../apps/desktop/src/main/window-manager", () => ({
  windowManager: { getEntryByWebContents: () => caller, getEntryById: () => caller }
}));
vi.mock("../../apps/desktop/src/main/config", () => ({ configManager: {} }));
vi.mock("../../apps/desktop/src/main/file-watcher", () => ({ fileWatcherManager: {} }));
vi.mock("../../apps/desktop/src/main/ipc/watcher-handler", () => ({ registerWatcherHandlers: vi.fn() }));

import { fileSystem } from "../../apps/desktop/src/main/file-system";
import { writeExistingFile } from "../../apps/desktop/src/main/file-system/guarded-write";
import { registerWorkspaceHandlers } from "../../apps/desktop/src/main/ipc/workspace-handler";

beforeAll(() => registerWorkspaceHandlers());

describe("editor writes against a shared on-disk baseline", () => {
  let root: string;
  let workspace: string;
  let filePath: string;
  const senderFrame = { url: caller.rendererUrl };
  const event = {
    sender: { isDestroyed: () => false, mainFrame: senderFrame },
    senderFrame
  } as Electron.IpcMainInvokeEvent;
  caller.window.webContents = event.sender;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "zhiyuan-guarded-write-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace);
    filePath = path.join(workspace, "note.md");
    await fs.writeFile(filePath, "original");
    caller.workspacePath = await fs.realpath(workspace);
    caller.scannedWorkspacePath = workspace;
    saveDialog.mockReset();
    showMessageBox.mockReset();
  });

  it("reads search batches only from eligible text files in the bound workspace", async () => {
    const read = handlers.get("workspace:read-search-batch")! as unknown as (
      event: Electron.IpcMainInvokeEvent,
      root: string,
      ids: string[]
    ) => Promise<IpcResultDTO<(string | null)[]>>;
    await fs.mkdir(path.join(workspace, "nested"));
    await fs.writeFile(path.join(workspace, "nested", "empty.md"), "");
    expect(await read(event, workspace, ["nested/empty.md", "gone.md", "note.md"])).toEqual({
      ok: true,
      value: ["", null, "original"]
    });
    expect(await read(event, root, ["note.md"])).toMatchObject({ ok: false });
    for (const invalid of [
      "../note.md",
      "nested/../note.md",
      "nested//file.md",
      ".git/secret.md",
      "dist/file.md",
      "private.png",
      ".private.md",
      filePath
    ]) {
      expect(await read(event, workspace, [invalid])).toMatchObject({ ok: false });
    }
    expect(await read(event, workspace, Array(257).fill("note.md"))).toMatchObject({ ok: false });
    const outside = path.join(root, "outside");
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, "file.md"), "private");
    await fs.symlink(outside, path.join(workspace, "link"), process.platform === "win32" ? "junction" : "dir");
    expect(await read(event, workspace, ["link/file.md"])).toEqual({ ok: true, value: [null] });
    const pending = read(event, workspace, ["note.md"]);
    caller.workspaceRevision++;
    expect(await pending).toMatchObject({ ok: false, error: { code: "SEARCH_READ_FAILED" } });
  });

  it("preserves UTF-8 and the conflict guard for editable files and never launches source code", async () => {
    for (const ext of ["markdown", "txt", "yml", "json", "mdx", "py", "sh", "ts", "csv"]) {
      const target = path.join(workspace, "sample." + ext);
      const original = "\uFEFF原文\r\n";
      await fs.writeFile(target, original);
      expect(await handlers.get("file:read")!(event, target)).toMatchObject({ ok: true, value: { content: original } });
      expect((await handlers.get("file:write")!(event, target, "edit", "stale")).ok).toBe(false);
      expect((await handlers.get("file:write")!(event, target, original + "edit", original)).ok).toBe(true);
      expect(await fs.readFile(target, "utf8")).toBe(original + "edit");
      expect((await handlers.get("shell:openPath")!(event, target)).ok).toBe(false);
    }
    expect((await handlers.get("shell:openNoteLink")!(event, path.join(workspace, "sample.sh"))).ok).toBe(false);
  });

  it("leaves unreadable or oversized text files untouched", async () => {
    for (const data of [Buffer.from([0xff, 0x80]), Buffer.from("x\0y"), Buffer.alloc(8 * 1024 * 1024 + 1, 97)]) {
      const target = path.join(workspace, "wrong.txt");
      await fs.writeFile(target, data);
      expect((await handlers.get("file:read")!(event, target)).ok).toBe(false);
      expect((await handlers.get("file:write")!(event, target, "replace")).ok).toBe(false);
      expect((await fs.readFile(target)).equals(data)).toBe(true);
    }
  });

  it("reads exact document bytes only under the current workspace and within the preview budget", async () => {
    const data = Buffer.from([0, 255, 4]);
    const pdf = path.join(workspace, "book.pdf");
    const outside = path.join(root, "book.pdf");
    const preview = handlers.get("file:readPreview")!;
    await fs.writeFile(pdf, data);
    await fs.writeFile(outside, data);
    expect(await preview(event, pdf)).toEqual({ ok: true, value: Uint8Array.from(data) });
    for (const target of [outside, filePath, workspace]) expect((await preview(event, target)).ok).toBe(false);
    await fs.truncate(pdf, 64 * 1024 * 1024 + 1);
    expect((await preview(event, pdf)).ok).toBe(false);
    await fs.writeFile(pdf, data);
    const pending = preview(event, pdf);
    caller.workspaceRevision++;
    expect((await pending).ok).toBe(false);
  });

  it("keeps binary attachments out of the text read and write APIs", async () => {
    const file = path.join(workspace, "cover.PNG");
    const original = Buffer.from([0xff, 0x00, 0x81]);
    await fs.writeFile(file, original);
    expect(await handlers.get("file:read")!(event, file)).toMatchObject({ ok: false });
    expect(await handlers.get("file:write")!(event, file, "draft")).toMatchObject({ ok: false });
    expect(await fs.readFile(file)).toEqual(original);
  });

  it("checks attachment metadata without traversing the parent directory for each file", async () => {
    const picture = path.join(workspace, "pic.png");
    await fs.writeFile(picture, "data");
    const enumerate = vi.spyOn(fs, "opendir");
    const canRead = handlers.get("file:canRead")!;
    expect(await canRead(event, picture)).toEqual({ ok: true, value: true });
    await fs.unlink(picture);
    expect(await canRead(event, picture)).toEqual({ ok: true, value: false });
    expect(enumerate).not.toHaveBeenCalled();
  });

  it("only creates and edits text files and preserves attachment extensions across IPC operations", async () => {
    const binary = path.join(workspace, "cover.PNG");
    const bytes = Buffer.from([0xff, 0x00, 0x81]);
    await fs.writeFile(binary, bytes);
    for (const channel of ["file:copy", "file:rename"]) {
      for (const name of ["binary.md", "binary.exe", "binary.jpg"]) {
        expect((await handlers.get(channel)!(event, binary, path.join(workspace, name))).ok).toBe(false);
      }
      expect((await handlers.get(channel)!(event, filePath, path.join(workspace, "draft.png"))).ok).toBe(false);
    }
    const unknown = path.join(workspace, "data.bin");
    await fs.writeFile(unknown, bytes);
    for (const channel of ["file:read", "file:write"]) {
      expect((await handlers.get(channel)!(event, unknown, "unsafe")).ok).toBe(false);
    }
    expect((await handlers.get("file:create")!(event, path.join(workspace, "draft.png"), "unsafe")).ok).toBe(false);
    expect((await fs.readdir(workspace)).sort()).toEqual(["cover.PNG", "data.bin", "note.md"]);
    expect(await fs.readFile(binary)).toEqual(bytes);
    expect(await fs.readFile(unknown)).toEqual(bytes);
  });

  it("rejects a redirected attachment folder for opening, copying, moving or deleting", async () => {
    const { shell } = await import("electron");
    const folder = path.join(workspace, "docs");
    const alias = path.join(workspace, "old");
    const document = path.join(folder, "guide.pdf");
    await fs.mkdir(folder);
    await fs.writeFile(document, "original");
    await fs.symlink(folder, alias, process.platform === "win32" ? "junction" : "dir");
    const redirected = path.join(alias, "guide.pdf");
    for (const channel of [
      "file:readPreview",
      "shell:openWith",
      "shell:openPath",
      "file:copy",
      "file:rename",
      "file:delete"
    ]) {
      expect((await handlers.get(channel)!(event, redirected, path.join(workspace, "other.pdf"))).ok).toBe(false);
    }
    const script = path.join(workspace, "run.exe");
    await fs.writeFile(script, "unsupported");
    expect((await handlers.get("shell:openPath")!(event, script)).ok).toBe(false);
    expect((await handlers.get("shell:openNoteLink")!(event, script)).ok).toBe(false);
    expect(shell.openPath).not.toHaveBeenCalled();
    expect((await handlers.get("shell:openPath")!(event, document)).ok).toBe(true);
    expect((await handlers.get("shell:openPath")!(event, folder)).ok).toBe(true);
    const { openWith } = await import("../../apps/desktop/src/main/workspace/open-with");
    vi.mocked(openWith).mockClear();
    const archive = path.join(workspace, "archive.7z");
    await fs.writeFile(archive, "data");
    expect((await handlers.get("shell:openNoteLink")!(event, archive)).ok).toBe(true);
    expect((await handlers.get("shell:openWith")!(event, archive)).ok).toBe(true);
    expect(openWith).toHaveBeenCalledTimes(2);
    expect(shell.openPath).not.toHaveBeenCalledWith(archive);
    expect(await fs.readFile(document, "utf8")).toBe("original");
  });

  it("counts dangling and outbound links as occupied names without opening their targets", async () => {
    const link = path.join(workspace, "photo (1).png");
    const outside = path.join(root, "other");
    await fs.mkdir(outside);
    await fs.symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    const exists = handlers.get("file:exists")!;
    expect(await exists(event, link)).toEqual({ ok: true, value: true });
    await fs.rmdir(outside);
    expect(await exists(event, link)).toEqual({ ok: true, value: true });
    expect((await exists(event, path.join(root, "secret.png"))).ok).toBe(false);
    expect((await exists(event, path.join(link, "secret.png"))).ok).toBe(false);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("serializes writes through symlink aliases and rejects the second stale window", async () => {
    const alias = path.join(root, "workspace-alias");
    await fs.symlink(workspace, alias, process.platform === "win32" ? "junction" : "dir");
    let release!: () => void;
    let started!: () => void;
    const writing = new Promise<void>((resolve) => (started = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const writeAtomic = fileSystem.writeFileAtomic.bind(fileSystem);
    vi.spyOn(fileSystem, "writeFileAtomic").mockImplementationOnce(async (...args) => {
      started();
      await gate;
      await writeAtomic(...args);
    });
    const first = writeExistingFile(filePath, "first window draft", "original");
    await writing;
    const second = writeExistingFile(path.join(alias, "note.md"), "second window draft", "original");
    const rejected = expect(second).rejects.toMatchObject({ code: "FILE_CONTENT_CONFLICT" });
    release();

    await Promise.all([first, rejected]);

    expect(await fs.readFile(filePath, "utf8")).toBe("first window draft");
    await writeExistingFile(filePath, "resolved draft", "first window draft");
    expect(await fs.readFile(filePath, "utf8")).toBe("resolved draft");
  });

  it("returns a distinct conflict code over the real IPC handler without overwriting the file", async () => {
    await fs.writeFile(filePath, "outside draft");

    const result = await handlers.get("file:write")!(event, filePath, "local draft", "original");

    expect(result).toMatchObject({ ok: false, error: { code: "FILE_CONTENT_CONFLICT" } });
    expect(await fs.readFile(filePath, "utf8")).toBe("outside draft");
  });

  it("does not recreate a file removed while another window's save is queued", async () => {
    let release!: () => void;
    let started!: () => void;
    const writing = new Promise<void>((resolve) => (started = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const write = fileSystem.writeFile.bind(fileSystem);
    vi.spyOn(fileSystem, "writeFile").mockImplementationOnce(async (...args) => {
      const result = await write(...args);
      started();
      await gate;
      return result;
    });
    const first = writeExistingFile(filePath, "first draft", "original");
    await writing;
    const second = writeExistingFile(filePath, "queued draft", "first draft");
    const rejected = expect(second).rejects.toMatchObject({ code: "ENOENT" });
    await fs.unlink(filePath);
    release();

    await Promise.all([first, rejected]);

    await expect(fs.stat(filePath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await fs.readdir(workspace)).toEqual([]);
  });

  it("keeps missing-file and workspace-boundary failures distinct from content conflicts", async () => {
    await fs.unlink(filePath);
    const missing = await handlers.get("file:write")!(event, filePath, "local draft", "original");
    expect(missing).toMatchObject({ ok: false, error: { code: "FILE_NOT_FOUND" } });
    await expect(fs.stat(filePath)).rejects.toMatchObject({ code: "ENOENT" });

    const outside = path.join(root, "outside.md");
    await fs.writeFile(outside, "private outside draft");
    const denied = await handlers.get("file:write")!(event, outside, "local draft", "private outside draft");
    expect(denied).toMatchObject({ ok: false, error: { code: "FILE_WRITE_FAILED" } });
    expect(await fs.readFile(outside, "utf8")).toBe("private outside draft");
  });

  it("distinguishes unreadable files from missing files over IPC", async () => {
    const read = handlers.get("file:read")!;
    vi.spyOn(fileSystem, "readFile").mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), { code: "EACCES" })
    );
    expect(await read(event, filePath, "")).toMatchObject({ ok: false, error: { code: "FILE_READ_FAILED" } });
    await fs.unlink(filePath);
    expect(await read(event, filePath, "")).toMatchObject({ ok: false, error: { code: "FILE_NOT_FOUND" } });
  });

  it("reports an editor note as missing after a directory replaces it", async () => {
    const canRead = handlers.get("file:canRead")!;
    expect(await canRead(event, filePath)).toEqual({ ok: true, value: true });
    await fs.unlink(filePath);
    expect(await canRead(event, filePath)).toEqual({ ok: true, value: false });
    await fs.mkdir(filePath);
    const otherFile = path.join(filePath, "keep.md");
    await fs.writeFile(otherFile, "independent contents");

    expect(await canRead(event, filePath)).toEqual({ ok: true, value: false });
    expect(await handlers.get("file:read")!(event, filePath, "")).toMatchObject({
      ok: false,
      error: { code: "FILE_NOT_FOUND" }
    });
    expect(await handlers.get("file:write")!(event, filePath, "draft", "original")).toMatchObject({
      ok: false,
      error: { code: "FILE_NOT_FOUND" }
    });
    expect(await fs.readFile(otherFile, "utf8")).toBe("independent contents");
  });

  it("rejects a receipt after its workspace alias is redirected to a same-named note inside the workspace", async () => {
    const alias = path.join(root, "alias");
    const alternate = path.join(workspace, "Alternate");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    await fs.mkdir(alternate);
    await fs.writeFile(path.join(alternate, "note.md"), "other note");
    await fs.symlink(workspace, alias, linkType);
    caller.scannedWorkspacePath = alias;

    const canRead = handlers.get("file:canRead")!;
    const note = path.join(alias, "note.md");
    expect(await canRead(event, note)).toEqual({ ok: true, value: true });
    await fs.rm(alias, { recursive: true, force: true });
    await fs.symlink(alternate, alias, linkType);
    expect(await fs.readFile(note, "utf8")).toBe("other note");
    expect(await canRead(event, note)).toEqual({ ok: true, value: false });
  });

  it("rejects a receipt after its note folder becomes a link to another folder in the workspace", async () => {
    const folder = path.join(workspace, "Archive");
    const alternate = path.join(workspace, "Alternate");
    const note = path.join(folder, "note.md");
    await Promise.all([fs.mkdir(folder), fs.mkdir(alternate)]);
    await Promise.all([
      fs.writeFile(note, "archived note"),
      fs.writeFile(path.join(alternate, "note.md"), "other note")
    ]);
    const canRead = handlers.get("file:canRead")!;
    expect(await canRead(event, note)).toEqual({ ok: true, value: true });

    await fs.rename(folder, path.join(workspace, "Moved"));
    await fs.symlink(alternate, folder, process.platform === "win32" ? "junction" : "dir");
    expect(await fs.readFile(note, "utf8")).toBe("other note");
    expect(await canRead(event, note)).toEqual({ ok: true, value: false });
  });

  it("rejects an old receipt when a different note occupies its case-insensitive spelling", async () => {
    const canRead = handlers.get("file:canRead")!;
    expect(await canRead(event, filePath)).toEqual({ ok: true, value: true });
    await fs.rename(filePath, path.join(workspace, "archived.md"));
    const replacement = path.join(workspace, "NOTE.MD");
    await fs.writeFile(replacement, "different note");
    expect(await fs.readdir(workspace)).not.toContain("note.md");

    expect(await canRead(event, filePath)).toEqual({ ok: true, value: false });
    expect(await canRead(event, replacement)).toEqual({ ok: true, value: true });
  });

  it.skipIf(process.platform === "win32")(
    "treats a backslash in a POSIX folder name as part of its note ID",
    async () => {
      const folder = path.join(workspace, "Archive\\2026");
      await fs.mkdir(folder);
      const note = path.join(folder, "note.md");
      await fs.writeFile(note, "archived note");
      expect(await handlers.get("file:canRead")!(event, note)).toEqual({ ok: true, value: true });
    }
  );

  it("recovers a missing workspace's draft only through the approved destination", async () => {
    await fs.rename(workspace, path.join(root, "moved"));
    expect(await handlers.get("file:read")!(event, filePath, "")).toMatchObject({
      ok: false,
      error: { code: "FILE_NOT_FOUND" }
    });
    expect(await handlers.get("file:write")!(event, filePath, "draft", "original")).toMatchObject({
      ok: false,
      error: { code: "FILE_NOT_FOUND" }
    });
    const outside = path.join(root, "recovered.md");
    expect(await handlers.get("file:create")!(event, outside, "draft")).toMatchObject({ ok: false });
    const saveDraftAs = handlers.get("file:saveDraftAs")!;
    saveDialog.mockResolvedValueOnce({ canceled: true });
    expect(await saveDraftAs(event, "recovered.md", "draft", "Save draft as")).toEqual({ ok: true, value: false });
    await expect(fs.stat(outside)).rejects.toMatchObject({ code: "ENOENT" });

    saveDialog.mockResolvedValueOnce({ canceled: false, filePath: outside });
    expect(await saveDraftAs(event, "recovered.md", "draft", "Save draft as")).toEqual({ ok: true, value: true });
    saveDialog.mockResolvedValueOnce({ canceled: false, filePath: outside }).mockResolvedValueOnce({ canceled: true });
    expect(await saveDraftAs(event, "recovered.md", "another draft", "Save draft as")).toEqual({
      ok: true,
      value: false
    });
    expect(await fs.readFile(outside, "utf8")).toBe("draft");
    expect(await fs.readFile(path.join(root, "moved", "note.md"), "utf8")).toBe("original");
  });

  it("lets the user select a new name within the same Save Draft As when the first one already exists", async () => {
    const output = path.join(root, "recovered.md");
    const destination = path.join(root, "draft.md");
    await fs.writeFile(output, "existing file");
    saveDialog
      .mockResolvedValueOnce({ canceled: false, filePath: output })
      .mockResolvedValueOnce({ canceled: false, filePath: destination });

    const saveDraftAs = handlers.get("file:saveDraftAs")!;
    expect(await saveDraftAs(event, "draft.md", "draft", "Save draft as", "Choose a new name.")).toEqual({
      ok: true,
      value: true
    });
    expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ message: "Choose a new name." })
    );
    expect(saveDialog).toHaveBeenCalledTimes(2);
    expect(await fs.readFile(output, "utf8")).toBe("existing file");
    expect(await fs.readFile(destination, "utf8")).toBe("draft");
  });

  it("removes a partially written recovery draft and allows retrying the selected filename", async () => {
    const output = path.join(root, "recovered.md");
    const draft = "complete draft";
    const saveDraftAs = handlers.get("file:saveDraftAs")!;
    const write = fs.writeFile;
    vi.spyOn(fs, "writeFile").mockImplementationOnce(async (stagedPath, _content, options) => {
      await write(stagedPath, "partial", options);
      throw Object.assign(new Error("Disk quota exceeded"), { code: "EDQUOT" });
    });
    saveDialog.mockResolvedValueOnce({ canceled: false, filePath: output });
    expect(await saveDraftAs(event, "recovered.md", draft, "Save draft as")).toMatchObject({
      ok: false,
      error: { code: "FILE_SAVE_DRAFT_FAILED" }
    });
    expect(await fs.readdir(root)).toEqual(["workspace"]);

    saveDialog.mockResolvedValueOnce({ canceled: false, filePath: output });
    expect(await saveDraftAs(event, "recovered.md", draft, "Save draft as")).toEqual({ ok: true, value: true });
    expect(await fs.readFile(output, "utf8")).toBe(draft);
    expect((await fs.readdir(root)).sort()).toEqual(["recovered.md", "workspace"]);
  });

  it("reports a blocked parent as missing only inside the approved workspace", async () => {
    const parent = path.join(workspace, "folder");
    const nestedFile = path.join(parent, "note.md");
    await fs.mkdir(parent);
    await fs.writeFile(nestedFile, "original");
    await fs.rename(parent, path.join(workspace, "moved-folder"));
    await fs.writeFile(parent, "replacement file");
    expect(await handlers.get("file:write")!(event, nestedFile, "draft", "original")).toMatchObject({
      ok: false,
      error: { code: "FILE_NOT_FOUND" }
    });
    expect(await handlers.get("file:create")!(event, nestedFile, "draft")).toMatchObject({ ok: false });
    expect(await fs.readFile(parent, "utf8")).toBe("replacement file");
    expect(await fs.readFile(path.join(workspace, "moved-folder", "note.md"), "utf8")).toBe("original");

    const outside = path.join(root, "outside.txt");
    await fs.writeFile(outside, "outside");
    expect(await handlers.get("file:write")!(event, path.join(outside, "note.md"), "draft", "original")).toMatchObject({
      ok: false,
      error: { code: "FILE_WRITE_FAILED" }
    });
  });

  it("saves an existing note with a filename near the filesystem limit", async () => {
    const longPath = path.join(workspace, `${"a".repeat(245)}.md`);
    await fs.rename(filePath, longPath);

    const result = await handlers.get("file:write")!(event, longPath, "edited", "original");

    expect(result).toMatchObject({ ok: true });
    expect(await fs.readFile(longPath, "utf8")).toBe("edited");
    expect(await fs.readdir(workspace)).toEqual([path.basename(longPath)]);
  });
});
