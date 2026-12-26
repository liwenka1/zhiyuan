// @vitest-environment jsdom
import { enableMapSet } from "immer";
import { beforeEach, afterEach, expect, it, vi } from "vitest";

const { renderer, write } = vi.hoisted(() => ({ renderer: { data: {} }, write: vi.fn() }));
vi.mock("@/ipc", () => ({ fileIpc: { write } }));
vi.mock("@/lib/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("@/lib/formatter", () => ({ formatMarkdown: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

// Re-evaluate the actual store modules while keeping Vite's data for the same window.
vi.mock("@/stores/hot-state", async (importOriginal) => {
  const { keepOnHotReload } = await importOriginal<typeof import("@/stores/hot-state")>();
  const keep: typeof keepOnHotReload = (_, key, create) => keepOnHotReload(renderer.data, key, create);
  return { keepOnHotReload: keep };
});

async function loadRevision() {
  vi.resetModules();
  const { useNoteStore: notes, flushAllDebouncedSaves: flush } = await import("@/stores/note-store");
  const { useFolderStore: folders } = await import("@/stores/use-folder-store");
  const { useWorkspaceStore: workspace } = await import("@/stores/use-workspace-store");
  const saves = await import("@/stores/note-store/persistence");
  const operations = await import("@/stores/note-store/operation-guard");
  return { notes, folders, workspace, saves, operations, flush };
}

const root = "/desktop/纸鸢";
const id = "纸鸢/A Beacon to Space.md";
const filePath = root + "/" + id;
const note = { id, filePath, title: "A Beacon to Space", content: "saved" };

beforeEach(() => {
  enableMapSet();
  renderer.data = {};
  write.mockReset().mockResolvedValue(undefined);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("keeps a mounted collaboration dialog in sync when a folder opens after hot reload", async () => {
  const dialog = await loadRevision();
  const list = await loadRevision();
  await list.workspace.getState().setWorkspacePath(root);
  list.workspace.getState().setLoading(false);
  list.folders.getState().selectFolder("纸鸢");
  list.notes.getState().setNotes([note]);
  list.notes.getState().selectNote(id);

  expect(dialog.workspace.getState().workspacePath).toBe(root);
  expect(dialog.folders.getState().selectedFolderId).toBe("纸鸢");
  expect(dialog.notes.getState().notes).toEqual([note]);
  expect(dialog.notes.getState().getSelectedNote()).toEqual(note);

  renderer.data = {};
  const otherWindow = await loadRevision();
  expect(otherWindow.workspace.getState().workspacePath).toBeNull();
  expect(otherWindow.notes.getState().notes).toHaveLength(0);
});

it("flushes a pending draft once before collaboration, including the original save baseline", async () => {
  const editor = await loadRevision();
  editor.workspace.setState({ workspacePath: root });
  editor.notes.setState({ notes: [note], selectedNoteId: id, editorContent: note.content });
  editor.saves.setLastSavedContent(id, note.content);
  editor.notes.getState().updateNoteContent("draft");
  const dialog = await loadRevision();
  expect(dialog.notes.getState().getSelectedNote()?.content).toBe("draft");
  expect(dialog.saves.hasPendingSave(filePath)).toBe(true);
  const release = dialog.operations.beginFileOperation();
  try {
    expect(editor.operations.isEditingBlocked()).toBe(true);
    await dialog.flush(dialog.notes.getState);
  } finally {
    release?.();
  }
  expect(editor.operations.isEditingBlocked()).toBe(false);
  expect(write).toHaveBeenCalledWith(filePath, "draft", note.content);
  expect(editor.saves.getLastSavedContent(id)).toBe("draft");
  expect(editor.saves.hasPendingSave(filePath)).toBe(false);
  await vi.runAllTimersAsync();
  expect(write).toHaveBeenCalledTimes(1);
});

it("does not bypass a save conflict recorded by another module revision", async () => {
  const dialog = await loadRevision();
  const editor = await loadRevision();
  editor.saves.recordSaveConflict(id, filePath, "draft", "external edit");
  await expect(dialog.flush(dialog.notes.getState)).rejects.toMatchObject({ code: "FILE_CONTENT_CONFLICT" });
  expect(write).not.toHaveBeenCalled();
});
