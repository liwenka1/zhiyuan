import fs from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ shell: { trashItem: vi.fn() } }));
import { fileSystem } from "../../apps/desktop/src/main/file-system";
import * as exclusiveRename from "../../apps/desktop/src/main/file-system/exclusive-rename";

describe("atomic note writes", () => {
  let root: string;
  const originalPlatform = process.platform;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "zhiyuan-atomic-write-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    Object.defineProperty(process, "platform", { value: originalPlatform });
    await rm(root, { recursive: true, force: true });
  });

  it("replaces an existing note with the complete new content", async () => {
    const filePath = path.join(root, "note.md");
    await writeFile(filePath, "old content");

    await fileSystem.writeFileAtomic(filePath, "new content");

    expect(await readFile(filePath, "utf8")).toBe("new content");
    expect(await readdir(root)).toEqual(["note.md"]);
  });

  it("rejects an editor save if the on-disk baseline changed", async () => {
    const filePath = path.join(root, "note.md");
    await writeFile(filePath, "external draft");

    await expect(fileSystem.writeFileAtomic(filePath, "local draft", "original")).rejects.toMatchObject({
      code: "FILE_CONTENT_CONFLICT"
    });

    expect(await readFile(filePath, "utf8")).toBe("external draft");
    expect(await readdir(root)).toEqual(["note.md"]);
  });

  it("checks the baseline again after the replacement has been prepared", async () => {
    const filePath = path.join(root, "note.md");
    await writeFile(filePath, "original");
    const open = fs.promises.open.bind(fs.promises);
    vi.spyOn(fs.promises, "open").mockImplementationOnce(async (...args) => {
      const handle = await open(...args);
      const sync = handle.sync.bind(handle);
      vi.spyOn(handle, "sync").mockImplementation(async () => {
        await sync();
        await writeFile(filePath, "external update during save");
      });
      return handle;
    });

    await expect(fileSystem.writeFileAtomic(filePath, "local draft", "original")).rejects.toMatchObject({
      code: "FILE_CONTENT_CONFLICT"
    });

    expect(await readFile(filePath, "utf8")).toBe("external update during save");
    expect(await readdir(root)).toEqual(["note.md"]);
  });

  it("treats an already-committed draft as an idempotent save without replacing it", async () => {
    const filePath = path.join(root, "note.md");
    await writeFile(filePath, "committed draft");
    const rename = vi.spyOn(fs.promises, "rename");

    await fileSystem.writeFileAtomic(filePath, "committed draft", "old baseline");

    expect(rename).not.toHaveBeenCalled();
    expect(await readFile(filePath, "utf8")).toBe("committed draft");
  });

  it("does not recreate a removed file when an editor save carries its old baseline", async () => {
    const filePath = path.join(root, "removed.md");

    await expect(fileSystem.writeFileAtomic(filePath, "local draft", "original")).rejects.toMatchObject({
      code: "ENOENT"
    });

    expect(await readdir(root)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("preserves a private note's POSIX permission bits", async () => {
    const filePath = path.join(root, "private.md");
    await writeFile(filePath, "private draft");
    await chmod(filePath, 0o600);

    await fileSystem.writeFileAtomic(filePath, "updated private draft", "private draft");

    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    expect(await readFile(filePath, "utf8")).toBe("updated private draft");
  });

  it.skipIf(process.platform === "win32")("keeps group permissions and writes new atomic files privately", async () => {
    const existingPath = path.join(root, "shared.md");
    const newPath = path.join(root, "new.md");
    await writeFile(existingPath, "old content");
    await chmod(existingPath, 0o640);

    await fileSystem.writeFileAtomic(existingPath, "new content");
    await fileSystem.writeFileAtomic(newPath, "new private file");

    expect((await stat(existingPath)).mode & 0o777).toBe(0o640);
    expect((await stat(newPath)).mode & 0o777).toBe(0o600);
  });

  it.each(["EPERM", "EEXIST"])("keeps the original note if replacement fails with %s on Windows", async (code) => {
    const filePath = path.join(root, "note.md");
    await writeFile(filePath, "original draft");
    Object.defineProperty(process, "platform", { value: "win32" });
    const error = Object.assign(new Error("replacement denied"), { code });
    vi.spyOn(fs.promises, "rename").mockRejectedValue(error);

    await expect(fileSystem.writeFileAtomic(filePath, "new draft")).rejects.toThrow("replacement denied");

    expect(await readFile(filePath, "utf8")).toBe("original draft");
    expect(await readdir(root)).toEqual(["note.md"]);
  });

  it("supports case-only file and folder renames on the current filesystem", async () => {
    const filePath = path.join(root, "note.md");
    const renamedFile = path.join(root, "Note.md");
    await writeFile(filePath, "original");
    await fileSystem.renameFile(filePath, renamedFile);
    expect(await readFile(renamedFile, "utf8")).toBe("original");

    const folderPath = path.join(root, "notes");
    await mkdir(folderPath);
    await fileSystem.renameFolder(folderPath, path.join(root, "Notes"));
    expect((await readdir(root)).sort()).toEqual(["Note.md", "Notes"]);
  });

  it("renames an attachment exclusively even when only its case changes", async () => {
    const source = path.join(root, "image.png");
    const target = path.join(root, "Image.png");
    const bytes = Buffer.from([0xff, 0, 0x81]);
    await writeFile(source, bytes);
    const verify = vi.fn();
    const exclusive = vi.spyOn(exclusiveRename, "renameExclusive");
    await fileSystem.renameFile(source, target, verify);
    expect(verify).toHaveBeenCalledOnce();
    expect(exclusive).toHaveBeenCalledExactlyOnceWith(source, target);
    expect(await readdir(root)).toEqual(["Image.png"]);
    expect(await readFile(target)).toEqual(bytes);
  });

  it("keeps the source and rolls back the rebased copy if a move races an external edit", async () => {
    const source = path.join(root, "note.md");
    const dir = path.join(root, "dest");
    const destination = path.join(dir, "note.md");
    await mkdir(dir);
    await writeFile(source, "![cover](./cover.png)");
    const link = fs.promises.link.bind(fs.promises);
    vi.spyOn(fs.promises, "link").mockImplementationOnce(async (from, to) => {
      await link(from, to);
      await writeFile(source, "externally edited");
    });

    await expect(fileSystem.renameFile(source, destination)).rejects.toThrow("source note changed");
    expect(await readFile(source, "utf8")).toBe("externally edited");
    expect(await readdir(dir)).toEqual([]);
  });

  it("preserves both notes if another writer creates the move destination", async () => {
    const source = path.join(root, "note.md");
    const dir = path.join(root, "dest");
    const destination = path.join(dir, "note.md");
    await mkdir(dir);
    await writeFile(source, "![cover](./cover.png)");
    const link = fs.promises.link.bind(fs.promises);
    vi.spyOn(fs.promises, "link").mockImplementationOnce(async (from, to) => {
      await writeFile(destination, "other note");
      return link(from, to);
    });

    await expect(fileSystem.renameFile(source, destination)).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(source, "utf8")).toBe("![cover](./cover.png)");
    expect(await readFile(destination, "utf8")).toBe("other note");
    expect(await readdir(dir)).toEqual(["note.md"]);
  });

  it("moves the original bytes when the volume cannot rename exclusively or hard-link", async () => {
    const source = path.join(root, "note.MD");
    const dir = path.join(root, "dest");
    const destination = path.join(dir, "note.MD");
    await mkdir(dir);
    const bytes = Buffer.from([0xff, 0xfe, 0x21, 0x5b, 0x61, 0x5d]);
    await writeFile(source, bytes, { mode: 0o600 });
    const unsupported = Object.assign(new Error("Unsupported"), { code: "ENOTSUP" });
    vi.spyOn(exclusiveRename, "renameExclusive").mockRejectedValueOnce(unsupported);
    vi.spyOn(fs.promises, "link").mockRejectedValueOnce(unsupported);

    await fileSystem.renameFile(source, destination);
    expect(await readFile(destination)).toEqual(bytes);
    if (process.platform !== "win32") expect((await stat(destination)).mode & 0o777).toBe(0o600);
    expect(await readdir(root)).toEqual(["dest"]);
    expect(await readdir(dir)).toEqual(["note.MD"]);
  });

  it("rejects a case-only rename when the destination identifies a different file", async () => {
    const firstPath = path.join(root, "note.md");
    const otherPath = path.join(root, "other.md");
    await writeFile(firstPath, "first");
    await writeFile(otherPath, "other");
    const firstStat = await lstat(firstPath);
    const otherStat = await lstat(otherPath);
    Object.defineProperty(process, "platform", { value: "win32" });
    vi.spyOn(fileSystem, "exists").mockResolvedValue(true);
    vi.spyOn(fs.promises, "lstat").mockResolvedValueOnce(firstStat).mockResolvedValueOnce(otherStat);
    const renameSpy = vi.spyOn(fs.promises, "rename");

    await expect(fileSystem.renameFile(firstPath, path.join(root, "Note.md"))).rejects.toThrow("already exists");
    expect(renameSpy).not.toHaveBeenCalled();
  });
});
