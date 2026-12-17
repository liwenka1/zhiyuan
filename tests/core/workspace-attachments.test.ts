// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/lib/i18n";
import { useViewStore, useNoteStore, useWorkspaceStore, useFolderStore } from "@/stores";
import { openWorkspaceFile } from "@/lib/open-workspace-file";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { useNoteHandlers } from "@/features/note-workspace/hooks/use-note-handlers";
import { useNoteData } from "@/features/note-workspace/hooks/use-note-data";
import { MarkdownRenderer } from "@/features/editor/components/markdown-renderer";
import { markdownToHTML } from "@/lib/markdown-processor";
import { workspaceMediaUrl } from "@/lib/local-resource";
import { EditorArea } from "@/features/editor/components/editor-area";
import { AttachmentPreview } from "@/features/editor/components/attachment-preview";
import { fileIpc, shellIpc } from "@/ipc";

vi.mock("@/ipc", () => ({
  configIpc: {},
  fileIpc: { delete: vi.fn(), read: vi.fn(), write: vi.fn(), canRead: vi.fn(async () => true) },
  folderIpc: {},
  watcherIpc: {},
  workspaceIpc: {},
  githubIpc: {},
  themeIpc: {},
  shellIpc: { openPath: vi.fn(async () => {}) }
}));
vi.mock("@/features/editor/components/editor-content", () => ({ EditorContent: () => null }));
vi.mock("@/features/editor/components/preview-content", () => ({ PreviewContent: () => null }));
vi.mock("@/features/terminal/components/terminal-panel", () => ({ TerminalPanel: () => null }));
vi.mock("@/lib/markdown-processor", () => ({ markdownToHTML: vi.fn() }));
vi.mock("@/features/export", () => ({ useNoteExport: () => ({}) }));
vi.mock("@/components/app", () => ({ DropHoverMask: () => null }));
vi.mock("@/hooks", () => ({
  useExternalMarkdownDrop: () => ({ isFileDropHover: false, isImportingExternal: false, dragHandlers: {} })
}));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 56,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 56 })),
    measureElement: () => {}
  })
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const file = (fileName: string) => ({
  id: "docs/" + fileName,
  title: fileName,
  fileName,
  filePath: "/workspace/docs/" + fileName,
  content: "",
  folderId: "docs",
  updatedAt: "2026-01-02"
});
const picture = file("封面 #1.PNG");
const draft = { ...file("test.md"), title: "test", content: "draft", updatedAt: "2026-01-01" };
const pdf = file("guide.pdf");

const hasGetAnimations = "getAnimations" in Element.prototype;
beforeAll(() => {
  if (!hasGetAnimations) Element.prototype.getAnimations = () => [];
});
afterAll(() => {
  if (!hasGetAnimations) Reflect.deleteProperty(Element.prototype, "getAnimations");
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("api", { utils: { getLocalResourceToken: () => "window-token" } });
  useWorkspaceStore.setState({ workspacePath: "/workspace" });
  useFolderStore.setState({ folders: [{ id: "docs", name: "docs" }], selectedFolderId: "docs" });
  useNoteStore.setState({ notes: [picture, draft, pdf, { ...file("root.zip"), id: "root.zip", folderId: null }] });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  useNoteStore.setState(useNoteStore.getInitialState());
  useViewStore.setState(useViewStore.getInitialState());
  useFolderStore.setState(useFolderStore.getInitialState());
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("toggles the list next to URL creation, remembers it and counts only displayed entries", async () => {
  function TestList() {
    const data = useNoteData();
    return createElement(
      "section",
      { "data-counts": data.foldersWithCount[0].noteCount + "/" + data.totalNoteCount },
      createElement(NoteList, { notes: data.formattedNotes, onSelectNote: openWorkspaceFile })
    );
  }
  await act(() => root.render(createElement(TestList)));
  const toggle = host.querySelector<HTMLButtonElement>("[aria-pressed]")!;
  const counts = () => host.querySelector("section")!.dataset.counts;
  expect(toggle.getAttribute("aria-label")).toBe(i18n.t("note:showOtherFiles"));
  expect(toggle.nextElementSibling?.getAttribute("aria-label")).toBe(i18n.t("note:createFromUrl"));
  expect(counts()).toBe("1/1");
  expect(host.textContent).not.toContain("guide.pdf");
  await act(() => toggle.click());
  expect(counts()).toBe("3/4");
  const rows = host.querySelectorAll("[data-note-item]");
  expect(rows[0].textContent).toContain("test");
  expect(rows[1].querySelector("img")?.src).toContain("__window=window-token");
  expect(rows[2].textContent).toContain("guide.pdf");
  expect(JSON.parse(localStorage.getItem("view-storage")!).state.showOtherFiles).toBe(true);
  await act(() => toggle.click());
  expect(counts()).toBe("1/1");
  expect(useNoteStore.getState().notes).toHaveLength(4);
});

it("opens hidden media in the workspace and documents in the default app without touching drafts", async () => {
  expect(openWorkspaceFile(draft.id)).toBe(true);
  expect(openWorkspaceFile(picture.id)).toBe(true);
  const store = useNoteStore.getState();
  expect(store.selectedNoteId).toBe(picture.id);
  store.updateNoteContent("unsafe");
  store.updateNoteContentById(picture.id, "unsafe");
  await store.saveNoteToFileSystem(picture.id, "unsafe");
  await store.togglePinNote(picture.id);
  await store.handleFileChangedEvent(picture.id, picture.filePath);
  await store.handleFileAddedEvent("later.png", "/workspace/later.png");
  expect(fileIpc.read).not.toHaveBeenCalled();
  expect(fileIpc.write).not.toHaveBeenCalled();
  expect(useNoteStore.getState().getSelectedNote()).toMatchObject({ content: "" });
  expect(openWorkspaceFile(pdf.id)).toBe(true);
  expect(shellIpc.openPath).toHaveBeenCalledWith(pdf.filePath);
  expect(useViewStore.getState().showOtherFiles).toBe(false);
  expect(openWorkspaceFile(draft.id)).toBe(true);
  expect(useNoteStore.getState().editorContent).toBe("draft");
});

it("batches attachment discovery, coalesces watcher duplicates and discards pending removals", async () => {
  const store = useNoteStore.getState();
  const updates = vi.fn();
  const unsubscribe = useNoteStore.subscribe(updates);
  try {
    const add = (id: string) => store.handleFileAddedEvent(id, "/workspace/" + id);
    const batch = Array.from({ length: 300 }, (_, i) => add("image-" + i + ".png"));
    batch.push(add("image-0.png"));
    await Promise.resolve();
    store.handleFileDeletedEvent("image-1.png");
    await Promise.all(batch);
    expect(useNoteStore.getState().notes).toHaveLength(store.notes.length + 299);
    expect(useNoteStore.getState().notes.find((note) => note.id === "image-1.png")).toBeUndefined();
    expect(updates).toHaveBeenCalledOnce();
    expect(fileIpc.canRead).toHaveBeenCalledTimes(300);
    const next = add("late.png");
    useWorkspaceStore.setState({ revision: useWorkspaceStore.getState().revision + 1 });
    await next;
    expect(updates).toHaveBeenCalledOnce();
    expect(fileIpc.read).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it.each([
  ["img", picture],
  ["video", file("clip.mp4")],
  ["audio", file("song.mp3")]
] as const)("uses a window-scoped media URL for %s", async (tag, item) => {
  await act(() => root.render(createElement(AttachmentPreview, { file: item })));
  const media = host.querySelector(tag)!;
  expect(media.src).toMatch(/^local-media:\/\/file\//);
  expect(media.src).toContain("__window=window-token");
  expect(media.src).toContain(encodeURIComponent(item.filePath));
  expect(host.querySelector(".cm-editor")).toBeNull();
});

it("deletes an attachment without saving it as a note and leaves the draft untouched", async () => {
  let handlers!: ReturnType<typeof useNoteHandlers>;
  function Harness() {
    handlers = useNoteHandlers({ onOpenRenameDialog: vi.fn(), onOpenCreateNoteDialog: vi.fn() });
    return null;
  }
  openWorkspaceFile(draft.id);
  await act(() => root.render(createElement(Harness)));
  await act(() => handlers.handleDeleteNote(picture, { skipConfirm: true }));
  expect(fileIpc.delete).toHaveBeenCalledWith(picture.filePath);
  expect(fileIpc.write).not.toHaveBeenCalled();
  expect(useNoteStore.getState().notes.map((item) => item.id)).not.toContain(picture.id);
  expect(useNoteStore.getState().editorContent).toBe(draft.content);
});

it("refreshes just the referenced preview when the missing image arrives, changes or disappears", async () => {
  const src = workspaceMediaUrl("/workspace/docs/../later.png") + "&size=1#part";
  const other = workspaceMediaUrl(picture.filePath);
  vi.mocked(markdownToHTML).mockResolvedValueOnce('<img src="' + src + '"><img src="' + other + '">');
  const content = "![](../later.png)";
  const onMediaRefresh = vi.fn();
  await act(async () => {
    root.render(createElement(MarkdownRenderer, { content, notePath: draft.filePath, onMediaRefresh }));
  });
  const [img, unrelated] = host.querySelectorAll("img");
  expect(img.src).toBe(src);
  const store = useNoteStore.getState();
  await act(() => store.handleFileAddedEvent("later.png", "/workspace/later.png"));
  const afterAdd = img.src;
  expect(afterAdd).toContain("__refresh=");
  expect(afterAdd).toContain("__window=window-token");
  expect(afterAdd).toContain("size=1");
  expect(afterAdd).toMatch(/#part$/);
  await act(() => store.handleFileChangedEvent("later.png", "/workspace/later.png"));
  expect(img.src).not.toBe(afterAdd);
  await act(() => store.handleFileDeletedEvent("later.png"));
  await act(() => store.handleFileAddedEvent("other.jpg", "/workspace/other.jpg"));
  expect(onMediaRefresh).toHaveBeenCalledTimes(3);
  expect(unrelated.src).toBe(other);
  expect(markdownToHTML).toHaveBeenCalledTimes(1);
  expect(fileIpc.write).not.toHaveBeenCalled();
});

it("retries the original spelling for case and Unicode aliases while preferring exact matches", async () => {
  const src = workspaceMediaUrl("/workspace/docs/Café.PNG");
  vi.mocked(markdownToHTML).mockResolvedValueOnce('<img src="' + src + '">');
  await act(async () => {
    root.render(createElement(MarkdownRenderer, { content: "![](Café.PNG)", notePath: draft.filePath }));
  });
  const image = host.querySelector("img")!;
  const store = useNoteStore.getState();
  const alias = file("café.png".normalize("NFD"));
  await act(() => store.handleFileAddedEvent(alias.id, alias.filePath));
  expect(image.src).toContain("__refresh=");
  expect(new URL(image.src).pathname).toBe(new URL(src).pathname);
  const exact = file("Café.PNG");
  await act(() => store.handleFileAddedEvent(exact.id, exact.filePath));
  const exactUrl = image.src;
  await act(() => store.handleFileChangedEvent(alias.id, alias.filePath));
  expect(image.src).toBe(exactUrl);
  await act(() => store.handleFileChangedEvent(exact.id, exact.filePath));
  expect(image.src).not.toBe(exactUrl);
  expect(fileIpc.write).not.toHaveBeenCalled();
});

it("uses a spreadsheet icon for mixed-case workbook extensions", async () => {
  await act(() => root.render(createElement(WorkspaceFileIcon, { id: "folder/sheet.XLSX" })));
  expect(host.querySelector("svg.lucide-file-spreadsheet")).not.toBeNull();
});

it("provides exactly the attachment commands for the active file and keeps the common toolbar order", async () => {
  const actions = {
    onShowNoteInExplorer: vi.fn(),
    onCopyNoteRelativePath: vi.fn(),
    onCopyNoteAbsolutePath: vi.fn(),
    onRenameNote: vi.fn(),
    onDuplicateNote: vi.fn(),
    onDeleteNote: vi.fn(),
    onPushToGitHub: vi.fn()
  };
  const video = file("clip.mp4");
  useNoteStore.setState({ notes: [draft, video], selectedNoteId: video.id, openNoteIds: [draft.id, video.id] });
  await act(() =>
    root.render(
      createElement(EditorArea, {
        notes: [draft, video],
        noteId: video.id,
        openNoteIds: [draft.id, video.id],
        hasNote: true,
        ...actions
      })
    )
  );
  const toolbar = host.querySelector("[data-workspace-toolbar]")!;
  expect(toolbar.textContent).not.toContain(video.title);
  const buttons = Array.from(toolbar.querySelectorAll("button"));
  expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
    i18n.t("editor:toolbar.terminal"),
    i18n.t("editor:toolbar.more")
  ]);
  const items = [
    ["openInDefaultApp", shellIpc.openPath, video.filePath],
    ["contextMenu.showInExplorer", actions.onShowNoteInExplorer, video],
    ["contextMenu.copyRelativePath", actions.onCopyNoteRelativePath, video],
    ["contextMenu.copyAbsolutePath", actions.onCopyNoteAbsolutePath, video],
    ["contextMenu.rename", actions.onRenameNote, video],
    ["contextMenu.duplicate", actions.onDuplicateNote, video],
    ["contextMenu.deleteFile", actions.onDeleteNote, video]
  ] as const;
  for (const [index, [, handler, target]] of items.entries()) {
    await act(() => buttons[1].click());
    const commands = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(commands.map((c) => c.textContent)).toEqual(items.map(([label]) => i18n.t("note:" + label)));
    await act(() => commands[index].click());
    expect(handler).toHaveBeenCalledExactlyOnceWith(target);
  }
  expect(actions.onPushToGitHub).not.toHaveBeenCalled();
});
