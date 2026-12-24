import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteStore, NoteStoreSet } from "../../apps/desktop/src/renderer/src/stores/note-store/types";

const { ipc, harness } = vi.hoisted(() => ({
  ipc: {
    read: vi.fn(),
    write: vi.fn(),
    create: vi.fn(),
    copy: vi.fn(),
    rename: vi.fn(),
    exists: vi.fn(),
    renameFolder: vi.fn(),
    setPinnedNotes: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn()
  },
  harness: { state: null as unknown as NoteStore }
}));
vi.mock("electron", () => ({ shell: {} }));
vi.mock("@/ipc", () => ({
  fileIpc: {
    read: ipc.read,
    write: ipc.write,
    create: ipc.create,
    copy: ipc.copy,
    rename: ipc.rename,
    exists: ipc.exists
  },
  folderIpc: { rename: ipc.renameFolder },
  configIpc: { setPinnedNotes: ipc.setPinnedNotes },
  watcherIpc: { pause: ipc.pause, resume: ipc.resume }
}));
vi.mock("@/lib/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("@/lib/formatter", () => ({ formatMarkdown: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock("../../apps/desktop/src/renderer/src/stores/note-store", () => ({
  useNoteStore: {
    getState: () => harness.state,
    setState: (update: ((state: NoteStore) => Partial<NoteStore>) | Partial<NoteStore>) => {
      Object.assign(harness.state, typeof update === "function" ? update(harness.state) : update);
    }
  }
}));

import { fileSystem } from "../../apps/desktop/src/main/file-system";
import { createNoteActions } from "../../apps/desktop/src/renderer/src/stores/note-store/actions";
import { createFileEventHandlers } from "../../apps/desktop/src/renderer/src/stores/note-store/file-events";
import { useWorkspaceStore } from "../../apps/desktop/src/renderer/src/stores/use-workspace-store";
import { useFolderStore } from "../../apps/desktop/src/renderer/src/stores/use-folder-store";
import {
  applyPersistence,
  clearAllDebouncedSaves,
  clearPendingSave,
  flushAllDebouncedSaves,
  getLastSavedContent,
  hasPendingSave,
  setLastSavedContent
} from "../../apps/desktop/src/renderer/src/stores/note-store/persistence";

describe("path changes preserve the actual file before watcher delivery", () => {
  let root: string;
  let watcher: FSWatcher | undefined;

  beforeEach(async () => {
    vi.clearAllMocks();
    root = await fs.mkdtemp(path.join(os.tmpdir(), "zhiyuan-path-content-"));
    await fs.mkdir(path.join(root, "dest"));
    await fs.mkdir(path.join(root, "folder", "child"), { recursive: true });
    ipc.read.mockImplementation((file: string) => fileSystem.readFile(file));
    ipc.write.mockImplementation((file: string, content: string, expected?: string) =>
      fileSystem.writeFile(file, content, expected)
    );
    ipc.copy.mockImplementation((from: string, to: string) => fileSystem.copyFile(from, to));
    ipc.create.mockImplementation((file: string, content: string) => fileSystem.createFile(file, content));
    ipc.rename.mockImplementation((oldPath: string, newPath: string) => fileSystem.renameFile(oldPath, newPath));
    ipc.renameFolder.mockImplementation((oldPath: string, newPath: string) =>
      fileSystem.renameFolder(oldPath, newPath)
    );
    ipc.exists.mockImplementation((file: string) => fileSystem.exists(file));
    useWorkspaceStore.setState({ workspacePath: root, isLoading: false });
    useFolderStore.setState({
      folders: [
        { id: "dest", name: "dest", path: path.join(root, "dest") },
        { id: "folder", name: "folder", path: path.join(root, "folder") }
      ],
      selectedFolderId: null
    });
    harness.state = {
      notes: [],
      selectedNoteId: null,
      editorContent: "",
      savingNoteIds: new Set(),
      openNoteIds: [],
      playingNoteIds: []
    } as unknown as NoteStore;
    const set: NoteStoreSet = (update) => {
      if (typeof update === "function") update(harness.state);
      else Object.assign(harness.state, update);
    };
    Object.assign(
      harness.state,
      createNoteActions(set, () => harness.state),
      applyPersistence(set, () => harness.state),
      createFileEventHandlers(set, () => harness.state)
    );
  });

  afterEach(async () => {
    clearAllDebouncedSaves();
    for (const note of harness.state.notes) clearPendingSave(note.id);
    clearPendingSave("a.md");
    clearPendingSave("folder/child/a.md");
    await watcher?.close();
    watcher = undefined;
    await fs.rm(root, { recursive: true, force: true });
  });

  async function addNote(id = "a.md", selected = true) {
    const filePath = path.join(root, ...id.split("/"));
    await fs.writeFile(filePath, "original");
    const fileName = path.basename(filePath);
    harness.state.notes.push({
      id,
      title: fileName.slice(0, -3),
      fileName,
      filePath,
      folderId: id.includes("/") ? id.split("/").slice(0, -1).join("/") : undefined,
      content: "original",
      isPinned: true
    });
    if (selected) {
      harness.state.selectedNoteId = id;
      harness.state.editorContent = "original";
    }
    setLastSavedContent(id, "original");
    return filePath;
  }

  it("duplicates, renames and moves attachments without text conversion or edits to referring notes", async () => {
    const picture = "folder/child/cover.PNG";
    const filePath = path.join(root, picture);
    const bytes = Buffer.from([0xff, 0x00, 0x82, 0xab]);
    await fs.writeFile(filePath, bytes);
    const article = path.join(root, "article.md");
    const body = "![](folder/child/cover.PNG)";
    await fs.writeFile(article, body);
    const state = harness.state;
    state.notes.push({
      id: picture,
      filePath,
      fileName: "cover.PNG",
      title: "cover.PNG",
      content: "",
      folderId: "folder"
    });
    state.notes.push({ id: "article.md", filePath: article, fileName: "article.md", title: "article", content: body });
    state.selectNote(picture);
    await state.duplicateNote(picture);
    await state.duplicateNote(picture);
    for (const name of ["cover (1).PNG", "cover (2).PNG"]) {
      expect(await fs.readFile(path.join(root, "folder", "child", name))).toEqual(bytes);
    }
    await state.renameNote(picture, "封面");
    expect(state.selectedNoteId).toBe("folder/child/封面.PNG");
    await fs.writeFile(path.join(root, "dest", "封面.PNG"), "existing");
    expect(await state.moveNote(state.selectedNoteId!, "dest")).toMatchObject({ moved: true, renamed: true });
    expect(await fs.readFile(path.join(root, "dest", "封面.PNG"), "utf8")).toBe("existing");
    expect(state.selectedNoteId).toBe("dest/封面 (1).PNG");
    expect(await state.moveNote(state.selectedNoteId!, "")).toMatchObject({ moved: true });
    expect(state.selectedNoteId).toBe("封面 (1).PNG");
    expect(await fs.readFile(path.join(root, state.selectedNoteId!))).toEqual(bytes);
    await useFolderStore.getState().renameFolder("folder", "renamed");
    expect(await fs.readFile(path.join(root, "renamed", "child", "cover (1).PNG"))).toEqual(bytes);
    expect(await fs.readFile(article, "utf8")).toBe(body);
    expect(state.notes.find((note) => note.id === "article.md")?.content).toBe(body);
    expect(ipc.read).not.toHaveBeenCalled();
    expect(ipc.write).not.toHaveBeenCalled();
    expect(ipc.create).not.toHaveBeenCalled();
    expect(ipc.copy).toHaveBeenCalledTimes(2);
  });

  it.skipIf(process.platform === "win32")(
    "keeps a literal backslash in the parent path when renaming an attachment",
    async () => {
      const parent = "folder/escaped\\name";
      const id = parent + "/image.jpg";
      const filePath = path.join(root, id);
      await fs.mkdir(path.dirname(filePath));
      await fs.writeFile(filePath, "fixture");
      harness.state.notes.push({
        id,
        filePath,
        fileName: "image.jpg",
        title: "image.jpg",
        content: "",
        folderId: "folder"
      });
      await harness.state.renameNote(id, "cover");
      expect(await fs.readFile(path.join(root, parent, "cover.jpg"), "utf8")).toBe("fixture");
      expect(harness.state.notes.some((n) => n.id === parent + "/cover.jpg")).toBe(true);
    }
  );

  it.skipIf(process.platform === "win32")("duplicates Markdown beside assets in a literal backslash path", async () => {
    const parent = "folder/escaped\\name";
    await fs.mkdir(path.join(root, parent));
    const id = parent + "/article.md";
    await addNote(id);
    await harness.state.duplicateNote(id);
    const copy = harness.state.notes.find((note) => note.id !== id)!;
    expect(path.dirname(copy.filePath!)).toBe(path.join(root, parent));
    expect(await fs.readFile(copy.filePath!, "utf8")).toBe("original");
  });

  it.skipIf(process.platform === "win32")("preserves line breaks and the attachment extension on move", async () => {
    const name = "file\nname.PDF";
    const filePath = path.join(root, name);
    await fs.writeFile(filePath, "fixture");
    harness.state.notes.push({ id: name, fileName: name, filePath, title: name, content: "" });
    expect(await harness.state.moveNote(name, "dest")).toMatchObject({ moved: true });
    expect(await fs.readFile(path.join(root, "dest", name), "utf8")).toBe("fixture");
    expect(ipc.write).not.toHaveBeenCalled();
  });

  async function watchBeforeExternalWrite() {
    const received: string[] = [];
    const delivered: string[] = [];
    const queued: string[] = [];
    let holdDelivery = true;
    const deliver = async (file: string) => {
      delivered.push(file);
      await harness.state.handleFileChangedEvent(path.relative(root, file).replaceAll("\\", "/"), file);
    };
    watcher = chokidar.watch(root, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 }
    });
    watcher.on("change", (file) => {
      received.push(file);
      if (holdDelivery) queued.push(file);
      else void deliver(file);
    });
    await new Promise<void>((resolve, reject) => {
      watcher!.once("ready", resolve);
      watcher!.once("error", reject);
    });
    return {
      received,
      delivered,
      release: async () => {
        holdDelivery = false;
        for (const file of queued.splice(0)) await deliver(file);
      }
    };
  }

  it.each(["rename", "move"] as const)(
    "does not overwrite an external draft when a clean selected note is %s",
    async (kind) => {
      const oldPath = await addNote();
      const notifications = await watchBeforeExternalWrite();
      await fs.writeFile(oldPath, "external new draft");
      await vi.waitFor(() => expect(notifications.received).toContain(oldPath));
      expect(notifications.delivered).toEqual([]);
      expect(harness.state.editorContent).toBe("original");

      if (kind === "rename") await harness.state.renameNote("a.md", "renamed");
      else expect(await harness.state.moveNote("a.md", "dest")).toMatchObject({ moved: true });

      const note = harness.state.notes[0];
      expect(ipc.write).not.toHaveBeenCalled();
      expect(await fs.readFile(note.filePath!, "utf8")).toBe("external new draft");
      expect(note.content).toBe("external new draft");
      expect(harness.state.editorContent).toBe("external new draft");
      expect(getLastSavedContent(note.id)).toBe("external new draft");
      expect(ipc.setPinnedNotes).toHaveBeenCalledWith(root, [note.id]);
      await notifications.release();
      expect(notifications.delivered).toContain(oldPath);

      harness.state.updateNoteContent("later local draft");
      await flushAllDebouncedSaves(() => harness.state);
      expect(await fs.readFile(note.filePath!, "utf8")).toBe("later local draft");
      expect(hasPendingSave(oldPath)).toBe(false);
      expect(await fileSystem.exists(oldPath)).toBe(false);
    }
  );

  it.each(["rename", "move"] as const)(
    "flushes a dirty note before %s without leaving a save on its old path",
    async (kind) => {
      const oldPath = await addNote();
      harness.state.updateNoteContent("local draft");
      if (kind === "rename") await harness.state.renameNote("a.md", "renamed");
      else expect(await harness.state.moveNote("a.md", "dest")).toMatchObject({ moved: true });
      const note = harness.state.notes[0];
      expect(await fs.readFile(note.filePath!, "utf8")).toBe("local draft");
      expect(note.content).toBe("local draft");
      expect(getLastSavedContent(note.id)).toBe("local draft");
      expect(hasPendingSave(oldPath)).toBe(false);
      await flushAllDebouncedSaves(() => harness.state);
      expect(await fileSystem.exists(oldPath)).toBe(false);
    }
  );

  it("moves an externally added nested note into its top-level folder", async () => {
    const id = "folder/child/a.md";
    const oldPath = path.join(root, "folder", "child", "a.md");
    await fs.writeFile(oldPath, "nested note");
    await harness.state.handleFileAddedEvent(id, oldPath);
    expect(harness.state.notes).toMatchObject([{ id, filePath: oldPath, folderId: "folder/child" }]);

    expect(await harness.state.moveNote(id, "folder")).toMatchObject({ moved: true });

    const newPath = path.join(root, "folder", "a.md");
    expect(harness.state.notes).toMatchObject([{ id: "folder/a.md", filePath: newPath, folderId: "folder" }]);
    expect(await fs.readFile(newPath, "utf8")).toBe("nested note");
    expect(await fileSystem.exists(oldPath)).toBe(false);
    expect(useFolderStore.getState().folders.find(({ id }) => id === "folder")?.noteCount).toBe(1);
    expect(await harness.state.moveNote("folder/a.md", "folder")).toEqual({ moved: false, reason: "same-folder" });
  });

  it("fits a collision suffix when moving a note whose name already occupies 255 bytes", async () => {
    const name = "x".repeat(252) + ".md";
    const source = await addNote(name);
    const existing = path.join(root, "dest", name);
    await fs.writeFile(existing, "destination note");

    expect(await harness.state.moveNote(name, "dest")).toMatchObject({ moved: true, renamed: true });
    const newName = "x".repeat(248) + " (1).md";
    expect(harness.state.notes[0].id).toBe("dest/" + newName);
    expect(await fs.readFile(path.join(root, "dest", newName), "utf8")).toBe("original");
    expect(await fs.readFile(existing, "utf8")).toBe("destination note");
    expect(await fileSystem.exists(source)).toBe(false);
  });

  it("keeps a moved draft and its save baseline pointed at the original images across multiple folders", async () => {
    const oldPath = await addNote();
    const sourceAssets = path.join(root, "assets");
    const otherAssets = path.join(root, "dest", "assets");
    await Promise.all([fs.mkdir(sourceAssets), fs.mkdir(otherAssets)]);
    await fs.writeFile(path.join(sourceAssets, "cover.png"), "original cover");
    await fs.writeFile(path.join(otherAssets, "cover.png"), "another cover");
    await fs.writeFile(path.join(root, "dest", "a.md"), "existing note");
    const lines = [
      "\uFEFF# Local draft",
      '![cover](./assets/cover.png "caption")',
      "![diagram][diagram]",
      "",
      '[diagram]: <assets/图 1.svg#drawing> "diagram title"',
      "",
      "<img alt='photo' src='assets/a%26b.jpg?size=2&amp;x=1#part'>",
      "",
      "[an ordinary link](./assets/cover.png)",
      "`![example](assets/cover.png)`",
      "```md",
      "<img src='assets/cover.png'>",
      "```",
      ""
    ];
    const draft = lines.join("\r\n");
    harness.state.updateNoteContent(draft);
    expect(await harness.state.moveNote("a.md", "dest")).toMatchObject({ moved: true, renamed: true });

    const updated = [...lines];
    updated[1] = '![cover](../assets/cover.png "caption")';
    updated[4] = '[diagram]: ../assets/%E5%9B%BE%201.svg#drawing "diagram title"';
    updated[6] = "<img alt='photo' src='../assets/a%26b.jpg?size=2&amp;x=1#part'>";
    const expected = updated.join("\r\n");
    for (const dir of ["dest", "folder"]) {
      if (dir === "folder") {
        expect(await harness.state.moveNote("dest/a (1).md", dir)).toMatchObject({ moved: true });
      }
      const id = dir + "/a (1).md";
      expect(await fs.readFile(path.join(root, id), "utf8")).toBe(expected);
      expect(harness.state.editorContent).toBe(expected);
      expect(getLastSavedContent(id)).toBe(expected);
    }
    expect(await fs.readFile(path.join(root, "dest", "a.md"), "utf8")).toBe("existing note");
    expect(await fs.readFile(path.join(sourceAssets, "cover.png"), "utf8")).toBe("original cover");
    expect(await fs.readFile(path.join(otherAssets, "cover.png"), "utf8")).toBe("another cover");
    expect(await fileSystem.exists(oldPath)).toBe(false);
  });

  it("moves an unopened subtree without reading or overwriting its bodies", async () => {
    const original = await addNote("folder/child/a.md", false);
    harness.state.notes[0].content = "";
    harness.state.notes[0].deferred = { bytes: 8 };
    await useFolderStore.getState().renameFolder("folder", "moved", "dest");
    expect(ipc.read).not.toHaveBeenCalled();
    expect(ipc.write).not.toHaveBeenCalled();
    const changed = harness.state.notes[0];
    expect(changed.id).toBe("dest/moved/child/a.md");
    expect(changed.deferred?.bytes).toBe(8);
    expect(await fs.readFile(changed.filePath!, "utf8")).toBe("original");
    expect(await fileSystem.exists(original)).toBe(false);
  });

  it("renames a directory with a clean nested note without writing the stale editor", async () => {
    const oldPath = await addNote("folder/child/a.md");
    await fs.writeFile(oldPath, "external nested draft");

    await useFolderStore.getState().renameFolder("folder", "renamed");

    const note = harness.state.notes[0];
    expect(ipc.write).not.toHaveBeenCalled();
    expect(note.id).toBe("renamed/child/a.md");
    expect(note.folderId).toBe("renamed/child");
    expect(await fs.readFile(note.filePath!, "utf8")).toBe("external nested draft");
    expect(note.content).toBe("external nested draft");
    expect(harness.state.editorContent).toBe("external nested draft");
    expect(getLastSavedContent(note.id)).toBe("external nested draft");
    expect(ipc.setPinnedNotes).toHaveBeenCalledWith(root, [note.id]);
  });

  it("flushes a dirty background note in a nested directory before renaming its parent", async () => {
    const oldPath = await addNote("folder/child/a.md", false);
    harness.state.updateNoteContentById("folder/child/a.md", "background local draft");

    await useFolderStore.getState().renameFolder("folder", "renamed");

    const note = harness.state.notes[0];
    expect(await fs.readFile(note.filePath!, "utf8")).toBe("background local draft");
    expect(note.content).toBe("background local draft");
    expect(getLastSavedContent(note.id)).toBe("background local draft");
    expect(hasPendingSave(oldPath)).toBe(false);
    expect(await fileSystem.exists(oldPath)).toBe(false);
  });

  it("refreshes a clean unselected note while leaving the current editor unchanged", async () => {
    const oldPath = await addNote("a.md", false);
    harness.state.editorContent = "another editor";
    await fs.writeFile(oldPath, "external background draft");

    await harness.state.renameNote("a.md", "renamed");

    expect(ipc.write).not.toHaveBeenCalled();
    expect(harness.state.notes[0].content).toBe("external background draft");
    expect(getLastSavedContent("renamed.md")).toBe("external background draft");
    expect(harness.state.editorContent).toBe("another editor");
  });

  it("duplicates the real clean source without overwriting it with cached content", async () => {
    const oldPath = await addNote();
    await fs.writeFile(oldPath, "external source");

    await harness.state.duplicateNote("a.md");

    expect(ipc.write).not.toHaveBeenCalled();
    expect(await fs.readFile(oldPath, "utf8")).toBe("external source");
    expect(harness.state.notes).toHaveLength(2);
    expect(await fs.readFile(harness.state.notes[1].filePath!, "utf8")).toBe("external source");
    expect(harness.state.editorContent).toBe("external source");
    expect(getLastSavedContent("a.md")).toBe("external source");
  });

  it("keeps a successful rename and its last known baseline if reading the new file fails", async () => {
    await addNote();
    ipc.read.mockRejectedValueOnce(new Error("read denied"));

    await expect(harness.state.renameNote("a.md", "renamed")).rejects.toThrow("read denied");

    expect(harness.state.notes[0].id).toBe("renamed.md");
    expect(getLastSavedContent("renamed.md")).toBe("original");
    expect(await fs.readFile(path.join(root, "renamed.md"), "utf8")).toBe("original");
    expect(ipc.setPinnedNotes).toHaveBeenCalledWith(root, ["renamed.md"]);
  });
});
