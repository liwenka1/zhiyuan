// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/lib/i18n";
import { useViewStore, useNoteStore, useWorkspaceStore, useFolderStore } from "@/stores";
import { openWorkspaceFile } from "@/lib/open-workspace-file";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { useNoteHandlers } from "@/features/note-workspace/hooks/use-note-handlers";
import { useNoteData } from "@/features/note-workspace/hooks/use-note-data";
import { getFileFilter, setFileFilter } from "@/stores/use-file-filter";
import { allFiles, notesOnly } from "@/lib/file-filter";
import { useShortcutDispatcher } from "@/hooks/use-shortcut-dispatcher";
import { MarkdownRenderer } from "@/features/editor/components/markdown-renderer";
import { markdownToHTML } from "@/lib/markdown-processor";
import { workspaceMediaUrl } from "@/lib/local-resource";
import {
  ReadingHistory,
  ReadingPosition,
  ReadingScope
} from "@/features/editor/components/file-preview/reading-position";
import { EditorArea } from "@/features/editor/components/editor-area";
import { AttachmentPreview } from "@/features/editor/components/attachment-preview";
import { fileIpc, shellIpc } from "@/ipc";
import { deferred } from "./helpers/deferred";

vi.mock("@/ipc", () => ({
  configIpc: {},
  fileIpc: { delete: vi.fn(), read: vi.fn(), readPreview: vi.fn(), write: vi.fn(), canRead: vi.fn(async () => true) },
  folderIpc: {},
  watcherIpc: {},
  workspaceIpc: {},
  githubIpc: {},
  themeIpc: {},
  shellIpc: { openPath: vi.fn(async () => {}), openWith: vi.fn(async () => {}) }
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
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * estimateSize() }))
  })
}));

const observers = new Map<Element, ResizeObserver & { callback: ResizeObserverCallback }>();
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

const hasStyleSheets = "adoptedStyleSheets" in document;
const hasGetAnimations = "getAnimations" in Element.prototype;
beforeAll(() => {
  if (!hasStyleSheets) document.adoptedStyleSheets = [];
  if (!hasGetAnimations) Element.prototype.getAnimations = () => [];
});
afterAll(() => {
  if (!hasStyleSheets) Reflect.deleteProperty(document, "adoptedStyleSheets");
  if (!hasGetAnimations) Reflect.deleteProperty(Element.prototype, "getAnimations");
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(public callback: ResizeObserverCallback) {}
      observe(node: Element) {
        observers.set(node, this);
      }
      unobserve(node: Element) {
        observers.delete(node);
      }
      disconnect() {
        for (const [node, observer] of observers) {
          if (observer === this) observers.delete(node);
        }
      }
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
  observers.clear();
  localStorage.clear();
  useNoteStore.setState(useNoteStore.getInitialState());
  useViewStore.setState(useViewStore.getInitialState());
  useFolderStore.setState(useFolderStore.getInitialState());
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("invalidates a changed text file without eagerly reading its body and refreshes loaded text", async () => {
  const source = { ...file("memo.txt"), deferred: { bytes: 7 } };
  useNoteStore.setState({ notes: [source] });
  const store = useNoteStore.getState();
  const old = store.notes[0].deferred;
  await store.handleFileChangedEvent(source.id, source.filePath);
  expect(useNoteStore.getState().notes[0].deferred).not.toBe(old);
  expect(fileIpc.read).not.toHaveBeenCalled();
  vi.mocked(fileIpc.read)
    .mockResolvedValueOnce({ content: "version1", mtime: 1 })
    .mockResolvedValueOnce({ content: "version2", mtime: 2 });
  await store.ensureNoteLoaded(source.id);
  store.selectNote(source.id);
  expect(useNoteStore.getState().editorContent).toBe("version1");
  await store.handleFileChangedEvent(source.id, source.filePath);
  expect(useNoteStore.getState().editorContent).toBe("version2");
  expect(fileIpc.write).not.toHaveBeenCalled();
});

it("keeps the latest selection when an earlier Markdown read finishes late", async () => {
  const slow = { ...file("slow.md"), deferred: { bytes: 4 } };
  useNoteStore.setState({ notes: [slow, draft], selectedNoteId: null, openNoteIds: [] });
  let resolve!: (value: { content: string; mtime: number }) => void;
  vi.mocked(fileIpc.read).mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    })
  );
  const afterOpen = vi.fn();
  expect(openWorkspaceFile(slow.id, afterOpen)).toBe(true);
  expect(useNoteStore.getState().selectedNoteId).toBeNull();
  expect(openWorkspaceFile(draft.id)).toBe(true);
  resolve({ content: "slow", mtime: 1 });
  await vi.waitFor(() => expect(useNoteStore.getState().notes[0].content).toBe("slow"));
  expect(useNoteStore.getState().selectedNoteId).toBe(draft.id);
  expect(useNoteStore.getState().editorContent).toBe(draft.content);
  expect(afterOpen).not.toHaveBeenCalled();
});

function filterProps(data: ReturnType<typeof useNoteData>) {
  return {
    value: data.fileFilter,
    onChange: data.setFileFilter,
    getTypeCounts: data.getTypeCounts,
    hiddenCount: data.hiddenCount,
    temporaryId: data.temporaryId
  };
}

it("keeps explicit choices in projects with no Markdown and offers one-click reset for an empty scope", async () => {
  const selected = { ...file("entry.ts"), content: "let value=1" };
  useWorkspaceStore.getState().setLoading(false, true);
  useNoteStore.setState({ notes: [selected, pdf], selectedNoteId: selected.id });
  function List() {
    const data = useNoteData();
    return createElement(NoteList, { notes: data.formattedNotes, filter: filterProps(data) });
  }
  await act(() => root.render(createElement(List)));
  expect(host.querySelectorAll("[data-note-item]")).toHaveLength(2);
  await act(() => setFileFilter("/workspace", notesOnly));
  expect(host.querySelectorAll("[data-note-item]")).toHaveLength(0);
  expect(host.textContent).toContain(i18n.t("note:filter.hidden", { count: 2 }));
  await act(() => host.querySelector<HTMLButtonElement>("[data-show-all-files]")!.click());
  expect(getFileFilter("/workspace")).toEqual(allFiles);
  expect(useNoteStore.getState().selectedNoteId).toBe(selected.id);
  expect(host.querySelectorAll("[data-note-item]")).toHaveLength(2);
});
it("only shows a nonmatching file during its explicit reveal", async () => {
  let data!: ReturnType<typeof useNoteData>;
  function Probe() {
    data = useNoteData();
    return null;
  }
  await act(() => root.render(createElement(Probe)));
  await act(() => {
    useNoteStore.setState({ selectedNoteId: pdf.id });
    useFolderStore.getState().revealFolder("docs", false);
  });
  expect(data.temporaryId).toBe(pdf.id);
  expect(data.formattedNotes.map((x) => x.id)).toContain(pdf.id);
  expect(data.fileFilter).toEqual(notesOnly);
  await act(() => useNoteStore.setState({ selectedNoteId: draft.id }));
  await act(() => useNoteStore.setState({ selectedNoteId: pdf.id }));
  expect(data.temporaryId).toBeUndefined();
  await act(() => {
    useFolderStore.getState().revealFolder("docs", false);
  });
  expect(data.temporaryId).toBe(pdf.id);
  await act(() => data.setFileFilter({ ...notesOnly, pinnedOnly: true }));
  expect(data.temporaryId).toBeUndefined();
  expect(data.formattedNotes).toHaveLength(0);
});
it("combines list filters, updates counts and clears empty results without opening files", async () => {
  const onSelectionChange = vi.fn();
  const onSelectNote = vi.fn();
  function TestList() {
    const data = useNoteData();
    return createElement(
      "section",
      { "data-counts": data.foldersWithCount[0].noteCount + "/" + data.totalNoteCount },
      createElement(NoteList, {
        notes: data.formattedNotes,
        filter: filterProps(data),
        onSelectNote,
        onSelectionChange,
        selectedNoteIds: [draft.id]
      })
    );
  }
  await act(() => root.render(createElement(TestList)));
  const trigger = host.querySelector<HTMLButtonElement>("[data-file-filter-trigger]")!;
  const counts = () => host.querySelector("section")!.dataset.counts;
  const summary = () => trigger.getAttribute("aria-description");
  const click = async (selector: string) =>
    act(() => {
      const button = document.querySelector<HTMLElement>(selector)!;
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      button.click();
    });
  expect(trigger.ariaLabel).toBe(i18n.t("note:filter.label"));
  expect(trigger.nextElementSibling?.getAttribute("aria-label")).toBe(i18n.t("note:createFromUrl"));
  expect(counts()).toBe("1/1");
  expect(summary()).toBe(i18n.t("note:filter.markdown"));
  expect(host.textContent).not.toContain("guide.pdf");
  await click("[data-file-filter-trigger]");
  const typeCells = [...document.querySelectorAll<HTMLElement>("[data-file-types] [data-file-type]")];
  expect(typeCells.map((cell) => cell.dataset.fileType)).toEqual([
    "all",
    "markdown",
    "plainText",
    "wordProcessing",
    "spreadsheet",
    "pdf",
    "image",
    "code"
  ]);
  expect(document.querySelector("[data-file-more-types-menu]")).toBeNull();
  expect(typeCells[0].textContent).toBe(i18n.t("note:filter.allTypes") + "3");
  expect(document.querySelector("[data-file-type=pdf]")?.textContent).toBe("PDF1");
  expect(document.querySelector("[data-file-type=wordProcessing]")?.textContent).toBe(
    i18n.t("note:filter.wordProcessing") + "0"
  );
  expect(document.querySelector("[data-file-type=markdown]")?.ariaChecked).toBe("true");
  expect(document.querySelector('[data-file-type=markdown] [data-file-icon="markdown"]')).not.toBeNull();
  expect(onSelectionChange).not.toHaveBeenCalled();
  await click("[data-file-type=all]");
  expect(summary()).toBeNull();
  expect(counts()).toBe("3/4");
  const rows = host.querySelectorAll("[data-note-item]");
  expect(rows[0].querySelector('[data-file-icon="image"]')).not.toBeNull();
  expect(rows[1].textContent).toContain("guide.pdf");
  expect(rows[2].textContent).toContain("test");
  await click("[data-file-type=pdf]");
  expect(counts()).toBe("1/1");
  await click("[data-file-type=image]");
  expect(counts()).toBe("2/2");
  expect(getFileFilter("/workspace").types).toEqual(["pdf", "image"]);
  await click("[data-file-pinned]");
  expect(summary()).toBe(["pdf", "image", "pinnedOnly"].map((name) => i18n.t("note:filter." + name)).join(" · "));
  expect(counts()).toBe("0/0");
  expect(host.textContent).toContain(i18n.t("note:filter.noMatches"));
  await act(() => {
    document
      .querySelector<HTMLElement>("[data-file-pinned]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(trigger.ariaExpanded).toBe("false");
  expect(onSelectionChange).not.toHaveBeenCalled();
  await act(() => setFileFilter("/workspace", { types: [".pdf", ".txt", ".md"], modified: "week", pinnedOnly: true }));
  expect(summary()).toBe(
    [".pdf", ".txt", ".md", i18n.t("note:filter.week"), i18n.t("note:filter.pinnedOnly")].join(" · ")
  );
  expect(host.querySelector("[data-file-filter-summary]")).toBeNull();
  expect(trigger.hasAttribute("data-filtered")).toBe(true);
  await click("[data-file-filter-trigger]");
  await click("[data-file-filter-clear]");
  expect(trigger.ariaExpanded).toBe("false");
  expect(onSelectionChange).not.toHaveBeenCalled();
  expect(summary()).toBeNull();
  expect(counts()).toBe("3/4");
  expect(getFileFilter("/workspace")).toEqual(allFiles);
  expect(trigger.hasAttribute("data-filtered")).toBe(false);
  expect(onSelectNote).not.toHaveBeenCalled();
  expect(fileIpc.read).not.toHaveBeenCalled();
  expect(useNoteStore.getState().notes).toHaveLength(4);
});

it("keeps the extra types in a keyboard-accessible submenu and counts only selected extra types", async () => {
  useNoteStore.setState({ notes: [draft, pdf, file("book.epub"), file("song.mp3"), file("clip.mp4")] });
  function TestList() {
    const data = useNoteData();
    return createElement(NoteList, { notes: data.formattedNotes, filter: filterProps(data) });
  }
  await act(() => root.render(createElement(TestList)));
  const trigger = host.querySelector<HTMLButtonElement>("[data-file-filter-trigger]")!;
  const cell = (name: string) => document.querySelector<HTMLElement>(`[data-file-type="${name}"]`)!;
  const press = (target: HTMLElement, key: string) =>
    act(() => {
      target.focus();
      target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
    });
  await act(() => trigger.click());
  const more = () => document.querySelector<HTMLElement>("[data-file-more-types]")!;
  const moreLabel = i18n.t("note:filter.moreTypes");
  const summary = (count: number) => moreLabel + i18n.t("note:filter.selectedCount", { count });
  await act(() => cell("pdf").click());
  expect(more().textContent).toBe(moreLabel);
  await press(more(), "ArrowRight");
  const extra = document.querySelectorAll<HTMLElement>("[data-file-more-types-menu] [data-file-type]");
  expect(Array.from(extra, (el) => el.dataset.fileType)).toEqual([
    "presentation",
    "ebook",
    "data",
    "audio",
    "video",
    "archive"
  ]);
  expect(cell("ebook").textContent).toBe(i18n.t("note:filter.ebook") + "1");
  await act(() => cell("ebook").click());
  expect(more().textContent).toBe(summary(1));
  await act(() => cell("audio").click());
  expect(more().ariaExpanded).toBe("true");
  expect(more().textContent).toBe(summary(2));
  expect(getFileFilter("/workspace").types).toEqual(["markdown", "pdf", "ebook", "audio"]);
  expect(host.textContent).toContain("song.mp3");
  expect(host.textContent).toContain("book.epub");
  expect(host.textContent).not.toContain("clip.mp4");
  await press(cell("audio"), "Escape");
  expect(more().ariaExpanded).toBe("false");
  expect(trigger.ariaExpanded).toBe("true");
  expect(more().textContent).toBe(summary(2));
  await press(more(), "Escape");
  await act(() => trigger.click());
  expect(more().textContent).toBe(summary(2));
  await act(() => more().click());
  expect(cell("audio").ariaChecked).toBe("true");
  await act(() => cell("audio").click());
  expect(more().textContent).toBe(summary(1));
  await press(cell("audio"), "ArrowLeft");
  await act(() => cell("all").click());
  expect(more().textContent).toBe(moreLabel);
  expect(getFileFilter("/workspace")).toEqual(allFiles);
  expect(fileIpc.read).not.toHaveBeenCalled();
});

it("keeps types, exact extensions, sorting and subfolder scope independent across workspaces", async () => {
  let data!: ReturnType<typeof useNoteData>;
  function Harness() {
    data = useNoteData();
    return null;
  }
  const ids = () => data.formattedNotes.map((file) => file.id);
  const child = { ...file("nested.TS"), id: "docs/sub/nested.TS", folderId: "docs/sub" };
  useFolderStore.setState({
    folders: [
      { id: "docs", name: "docs" },
      { id: "docs/sub", name: "sub" }
    ]
  });
  useNoteStore.setState({ notes: [child, file("utils.js"), picture, draft, pdf] });
  await act(() => root.render(createElement(Harness)));
  expect(data.fileFilter).toEqual(notesOnly);
  await act(() => data.setFileSort({ field: "name", direction: "desc" }));
  await act(() => data.setFileFilter({ ...allFiles, types: [".ts", ".js"] }));
  expect(ids()).toEqual(["docs/utils.js", child.id]);
  expect(data.getTypeCounts().get(".ts")).toBe(1);
  expect(data.getTypeCounts().get("code")).toBe(2);
  expect(data.getTypeCounts().has("plainText")).toBe(false);
  expect(data.foldersWithCount.map((f) => f.noteCount)).toEqual([2, 1]);
  await act(() => useFolderStore.getState().toggleChildren());
  expect(ids()).toEqual(["docs/utils.js"]);
  expect(data.foldersWithCount.map((f) => f.noteCount)).toEqual([1, 1]);
  await act(() => useWorkspaceStore.setState({ workspacePath: "/other" }));
  expect(data.fileFilter).toEqual(notesOnly);
  await act(() => data.setFileFilter(allFiles));
  await act(() => useWorkspaceStore.setState({ workspacePath: "/workspace/" }));
  expect(ids()).toEqual(["docs/utils.js"]);
  await act(() => root.render(null));
  await act(() => root.render(createElement(Harness)));
  expect(data.fileFilter.types).toEqual([".ts", ".js"]);
  expect(data.fileSort.field).toBe("name");
  expect(fileIpc.read).not.toHaveBeenCalled();
});

it("validates file filters from disk and synchronizes windows for the same workspace", async () => {
  const key = "file-filter:/workspace";
  let data!: ReturnType<typeof useNoteData>;
  function Harness() {
    data = useNoteData();
    return null;
  }
  localStorage.setItem(key, "{bad");
  await act(() => root.render(createElement(Harness)));
  expect(data.fileFilter).toEqual(notesOnly);
  localStorage.setItem(key, JSON.stringify({ ...allFiles, types: ["image"] }));
  await act(() => window.dispatchEvent(new StorageEvent("storage", { key: "file-filter:/other" })));
  expect(data.fileFilter).toEqual(notesOnly);
  await act(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  expect(data.formattedNotes.map((f) => f.id)).toEqual([picture.id]);
  localStorage.removeItem(key);
  await act(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  expect(data.fileFilter).toEqual(notesOnly);
});

it("updates a Today filter across local midnight without a file event", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 25, 23, 59, 59));
    useNoteStore.setState({ notes: [{ ...draft, updatedAt: new Date().toISOString() }] });
    let data!: ReturnType<typeof useNoteData>;
    function Harness() {
      data = useNoteData();
      return null;
    }
    await act(() => root.render(createElement(Harness)));
    await act(() => data.setFileFilter({ ...allFiles, modified: "today" }));
    expect(data.formattedNotes).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    expect(data.formattedNotes).toHaveLength(0);
    expect(data.hiddenCount).toBeGreaterThan(0);
    await act(() => root.render(null));
  } finally {
    vi.useRealTimers();
  }
});

it("persists sorting per workspace and reapplies it on folder changes, reload and switching back", async () => {
  let data!: ReturnType<typeof useNoteData>;
  function Harness() {
    data = useNoteData();
    return null;
  }
  const ids = () => data.formattedNotes.map((file) => file.id);
  useViewStore.setState({ showOtherFiles: true });
  await act(() => root.render(createElement(Harness)));
  expect(ids()).toEqual([picture.id, pdf.id, draft.id]);
  await act(() => data.setFileSort({ field: "name", direction: "desc" }));
  expect(ids()).toEqual([draft.id, pdf.id, picture.id]);
  await act(() => useFolderStore.setState({ selectedFolderId: null }));
  expect(ids()).toEqual([draft.id, "root.zip", pdf.id, picture.id]);
  await act(() => useWorkspaceStore.setState({ workspacePath: "/other" }));
  expect(data.fileSort).toEqual({ field: "updatedAt", direction: "desc" });
  await act(() => data.setFileSort({ field: "createdAt", direction: "asc" }));
  await act(() => useWorkspaceStore.setState({ workspacePath: "/workspace/" }));
  expect(data.fileSort).toEqual({ field: "name", direction: "desc" });
  await act(() => root.render(null));
  await act(() => root.render(createElement(Harness)));
  expect(data.fileSort).toEqual({ field: "name", direction: "desc" });
  await act(() => useWorkspaceStore.setState({ workspacePath: "/other" }));
  expect(data.fileSort).toEqual({ field: "createdAt", direction: "asc" });
});

it("validates saved sorting and tracks only the active workspace's preference from other windows", async () => {
  let data!: ReturnType<typeof useNoteData>;
  function Harness() {
    data = useNoteData();
    return null;
  }
  const key = "file-sort:/workspace";
  localStorage.setItem(key, JSON.stringify({ state: { field: "size", direction: "bad" }, version: 0 }));
  await act(() => root.render(createElement(Harness)));
  expect(data.fileSort).toEqual({ field: "updatedAt", direction: "desc" });
  const sort = { field: "name", direction: "asc" };
  localStorage.setItem(key, JSON.stringify({ state: sort, version: 0 }));
  await act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "file-sort:/other" }));
  });
  expect(data.fileSort.field).toBe("updatedAt");
  await act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  expect(data.fileSort).toEqual(sort);
  localStorage.removeItem(key);
  await act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  expect(data.fileSort).toEqual({ field: "updatedAt", direction: "desc" });
});

it("groups sort and layout choices and keeps selections, icons and sorting when switching rows", async () => {
  const onSelectionChange = vi.fn();
  const onSelectNote = vi.fn();
  const selection = [picture.id, draft.id];
  function Harness() {
    const data = useNoteData();
    const { formattedNotes, fileSort, setFileSort } = data;
    return createElement(NoteList, {
      notes: formattedNotes,
      filter: filterProps(data),
      fileSort,
      onFileSortChange: setFileSort,
      selectedNoteIds: selection,
      selectionAnchorId: draft.id,
      onSelectionChange,
      onSelectNote
    });
  }
  useViewStore.setState({ showOtherFiles: true });
  useNoteStore.setState({
    notes: [
      { ...picture, createdAt: "2025-01-02" },
      { ...pdf, createdAt: "2025-01-01" },
      { ...draft, createdAt: "2025-01-03" }
    ]
  });
  await act(() => root.render(createElement(Harness)));
  const rows = () => Array.from(host.querySelectorAll<HTMLElement>("[data-note-item]"));
  const titles = () => rows().map((row) => row.querySelector(".truncate")?.textContent);
  const trigger = host.querySelector<HTMLButtonElement>("[data-file-sort-trigger]")!;
  expect(trigger.ariaLabel).toBe(i18n.t("note:sort.label"));
  expect(trigger.nextElementSibling?.getAttribute("aria-label")).toBe(i18n.t("note:filter.label"));
  expect(titles()).toEqual([picture.title, pdf.title, draft.title]);
  const click = async (target: HTMLElement) => {
    await act(() => {
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      target.click();
    });
  };
  await click(trigger);
  const options = () => [...document.querySelectorAll<HTMLElement>('[data-file-sort-menu] [role="menuitemradio"]')];
  const checked = () =>
    options()
      .filter((item) => item.ariaChecked === "true")
      .map((item) => item.textContent);
  const labels = (...keys: string[]) => keys.map((key) => i18n.t("note:sort." + key));
  const groups = [...document.querySelectorAll('[data-file-sort-menu] [role="group"]')];
  expect(groups.map((group) => document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent)).toEqual(
    labels("field", "direction", "layout")
  );
  expect(groups.map((group) => group.querySelectorAll('[role="menuitemradio"]').length)).toEqual([3, 2, 2]);
  expect(options().map((item) => item.textContent)).toEqual(
    labels("name", "createdAt", "updatedAt", "asc", "desc", "standard", "compact")
  );
  expect(checked()).toEqual(labels("updatedAt", "desc", "standard"));
  await click(options()[1]);
  expect(titles()).toEqual([draft.title, picture.title, pdf.title]);
  expect(rows().map((row) => row.querySelector("time")!.dateTime)).toEqual(["2025-01-03", "2025-01-02", "2025-01-01"]);
  expect(rows()[1].querySelector('[data-file-icon="image"]')).not.toBeNull();
  await click(options()[3]);
  expect(titles()).toEqual([pdf.title, picture.title, draft.title]);
  expect(checked()).toEqual(labels("createdAt", "asc", "standard"));
  await click(options()[6]);
  expect(checked()).toEqual(labels("createdAt", "asc", "compact"));
  expect(titles()).toEqual([pdf.title, picture.title, draft.title]);
  expect(rows()[1].querySelector('[data-file-icon="image"]')).not.toBeNull();
  expect(host.querySelector("time")).toBeNull();
  expect(getFileFilter("/workspace")).toEqual(allFiles);
  await click(options()[0]);
  expect(checked()).toEqual(labels("name", "asc", "compact"));
  expect(host.querySelector("time")).toBeNull();
  await click(options()[5]);
  expect(titles()).toEqual([picture.title, pdf.title, draft.title]);
  expect(rows()[0].querySelector("time")!.dateTime).toBe(picture.updatedAt);
  await act(() => {
    options()[0].focus();
    options()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(trigger.ariaExpanded).toBe("false");
  expect(onSelectionChange).not.toHaveBeenCalled();
  expect(onSelectNote).not.toHaveBeenCalled();
  await act(() => {
    rows()[0]
      .querySelector("button")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
  });
  expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith({
    anchorId: draft.id,
    noteIds: [picture.id, pdf.id, draft.id]
  });
});

it("updates local file dates at midnight, on wake and when switching languages", async () => {
  const language = i18n.language;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    vi.setSystemTime(new Date(2025, 11, 31, 23, 59, 59));
    await i18n.changeLanguage("zh");
    const notes = [
      { ...draft, updatedAt: new Date(2025, 11, 31, 9, 5).toISOString() },
      { ...pdf, updatedAt: new Date(2025, 11, 30, 0, 2).toISOString() },
      { ...picture, updatedAt: new Date(2025, 7, 12, 17, 30).toISOString() },
      { ...file("broken.txt"), updatedAt: "invalid" },
      { ...file("empty.md"), updatedAt: undefined }
    ];
    const labels = () => [...host.querySelectorAll("time")].map((element) => element.textContent);
    await act(() => root.render(createElement(NoteList, { notes })));
    expect(labels()).toEqual(["09:05", "昨天 00:02", "8月12日"]);
    expect(host.querySelector("time")?.dateTime).toBe(notes[0].updatedAt);
    expect(host.querySelector("time")?.hasAttribute("title")).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(labels()).toEqual(["昨天 09:05", "2025年12月30日", "2025年8月12日"]);
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    expect(labels()).toEqual(["Yesterday 09:05", "Dec 30, 2025", "Aug 12, 2025"]);
    vi.setSystemTime(new Date(2026, 0, 3, 10));
    await act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(labels()[0]).toBe("Dec 31, 2025");
  } finally {
    await act(() => root.render(null));
    vi.useRealTimers();
    await i18n.changeLanguage(language);
  }
});

it("remembers list layout per workspace and syncs only its own key without changing sort", async () => {
  const onFileSortChange = vi.fn();
  const notes = [{ ...draft, isPinned: true }, pdf];
  const mount = () => act(() => root.render(createElement(NoteList, { notes, onFileSortChange })));
  const switchTo = (workspacePath: string) => act(() => useWorkspaceStore.setState({ workspacePath }));
  const sync = (key: string) =>
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
  const dates = () => host.querySelectorAll("time").length;
  const key = "file-list-layout:/workspace";
  await mount();
  expect(dates()).toBe(2);
  const button = host.querySelector<HTMLButtonElement>("[data-file-sort-trigger]")!;
  await act(() => button.click());
  const options = document.querySelectorAll<HTMLElement>('[data-file-sort-menu] [role="menuitemradio"]');
  await act(() => options[6].click());
  expect(dates()).toBe(0);
  expect(host.querySelector("[data-note-item] .lucide-pin")).not.toBeNull();
  expect(onFileSortChange).not.toHaveBeenCalled();
  expect(localStorage.getItem("file-sort:/workspace")).toBeNull();
  await act(() => root.render(null));
  await mount();
  expect(dates()).toBe(0);
  await switchTo("/other");
  expect(dates()).toBe(2);
  await switchTo("/workspace/");
  expect(dates()).toBe(0);
  localStorage.setItem(key, JSON.stringify({ state: { layout: "invalid" }, version: 0 }));
  await sync("file-list-layout:/other");
  expect(dates()).toBe(0);
  await sync(key);
  expect(dates()).toBe(2);
  expect(host.querySelector("[data-note-item] .lucide-pin")).not.toBeNull();
});

it("keeps media, documents and archives inside the workspace without touching drafts", async () => {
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
  expect(useNoteStore.getState().selectedNoteId).toBe(pdf.id);
  expect(openWorkspaceFile("root.zip")).toBe(true);
  expect(useNoteStore.getState().selectedNoteId).toBe("root.zip");
  expect(shellIpc.openPath).not.toHaveBeenCalled();
  expect(shellIpc.openWith).not.toHaveBeenCalled();
  expect(getFileFilter("/workspace")).toEqual(notesOnly);
  expect(openWorkspaceFile(draft.id)).toBe(true);
  expect(useNoteStore.getState().editorContent).toBe("draft");
});

it("only opens the application picker after an explicit click on the unsupported file page", async () => {
  const archive = file("backup.zip");
  await act(() => root.render(createElement(AttachmentPreview, { file: archive })));
  expect(host.textContent).toContain(i18n.t("note:fileView.unsupported"));
  expect(shellIpc.openPath).not.toHaveBeenCalled();
  expect(shellIpc.openWith).not.toHaveBeenCalled();
  await act(() => host.querySelector("button")!.click());
  expect(shellIpc.openWith).toHaveBeenCalledExactlyOnceWith(archive.filePath);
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

it("remembers native volume and mute across audio and video previews and restores them from storage", async () => {
  const open = async (name: string) => {
    await act(() => root.render(createElement(AttachmentPreview, { key: name, file: file(name) })));
    return host.querySelector<HTMLMediaElement>("audio,video")!;
  };
  const video = await open("review.mp4");
  expect(video.controls).toBe(true);
  expect(video.volume).toBe(1);
  expect(video.muted).toBe(false);
  await act(() => {
    video.volume = 0.35;
    video.muted = true;
    video.dispatchEvent(new Event("volumechange"));
  });
  const storage = localStorage.getItem("view-storage")!;
  expect(JSON.parse(storage).state).toMatchObject({ mediaVolume: 0.35, mediaMuted: true });
  useViewStore.setState(useViewStore.getInitialState());
  localStorage.setItem("view-storage", storage);
  await useViewStore.persist.rehydrate();
  const audio = await open("song.m4a");
  expect(audio.controls).toBe(true);
  expect(audio.volume).toBe(0.35);
  expect(audio.muted).toBe(true);
  await act(() => {
    audio.muted = false;
    audio.volume = 0;
    audio.dispatchEvent(new Event("volumechange"));
  });
  const next = await open("next.mov");
  expect(next.volume).toBe(0);
  expect(next.muted).toBe(false);
});

it.each(["clip.mp4", "speech.wav"])("resumes %s paused, but discards an expired timestamp", async (name) => {
  const history = new ReadingHistory();
  async function open(path: string, duration: number) {
    await act(() =>
      root.render(
        createElement(ReadingScope, {
          key: path,
          path,
          history,
          children: createElement(AttachmentPreview, { file: file(path) })
        })
      )
    );
    const media = host.querySelector<HTMLMediaElement>("audio,video")!;
    Object.defineProperties(media, { duration: { value: duration }, readyState: { value: 2 } });
    await act(() => {
      media.dispatchEvent(new Event("loadedmetadata"));
    });
    expect(media.paused).toBe(true);
    expect(media.autoplay).toBe(false);
    expect(media.style.visibility).toBe("hidden");
    await act(() => {
      media.dispatchEvent(new Event("loadeddata"));
    });
    expect(media.style.visibility).not.toBe("hidden");
    return media;
  }
  const first = await open(name, 120);
  first.currentTime = 52.5;
  const other = await open("other.wav", 75);
  expect(other.currentTime).toBe(0);
  const same = await open(name, 120);
  expect(same.currentTime).toBe(52.5);
  await open("other.wav", 75);
  const shorter = await open(name, 10);
  expect(shorter.currentTime).toBe(0);
});

it("falls back to the native volume when saved preferences are invalid", async () => {
  localStorage.setItem("view-storage", JSON.stringify({ state: { mediaVolume: 2, mediaMuted: "false" }, version: 0 }));
  await useViewStore.persist.rehydrate();
  await act(() => root.render(createElement(AttachmentPreview, { file: file("clip.mp4") })));
  const media = host.querySelector("video")!;
  expect(media.volume).toBe(1);
  expect(media.muted).toBe(false);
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

it("uses file icons for mixed media rows without loading thumbnails", async () => {
  const notes = [picture, file("map.svg"), file("clip.mp4"), file("song.ogg"), pdf];
  const onSelectNote = vi.fn();
  await act(() => root.render(createElement(NoteList, { notes, onSelectNote })));
  const rows = Array.from(host.querySelectorAll("[data-note-item]"));
  expect(rows.map((row) => row.querySelector<HTMLElement>("[data-file-icon]")?.dataset.fileIcon)).toEqual([
    "image",
    "svg",
    "video",
    "audio",
    "pdf"
  ]);
  expect(host.querySelector("img, video, audio")).toBeNull();
  await act(() => rows[0].querySelector("button")!.click());
  expect(onSelectNote).toHaveBeenCalledExactlyOnceWith(picture.id);
});

it.each(["Macintosh", "Windows"])("keeps Markdown shortcuts out of attachment previews on %s", async (platform) => {
  const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(platform);
  const context = {
    openSettings: vi.fn(),
    openCreateFolderDialog: vi.fn(),
    openRssImportDialog: vi.fn(),
    openUrlCreateDialog: vi.fn(),
    toggleNoteSearch: vi.fn(),
    formatNote: vi.fn()
  };
  function Shortcuts() {
    useShortcutDispatcher({ context });
    return null;
  }
  const primary = platform === "Macintosh" ? { metaKey: true } : { ctrlKey: true };
  const press = (code: string, modifiers: KeyboardEventInit = primary) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { code, cancelable: true, ...modifiers }));
    });
  try {
    useNoteStore.getState().selectNote(picture.id);
    useViewStore.getState().setExclusiveMode("split");
    await act(() => root.render(createElement(Shortcuts)));
    for (const code of ["Digit1", "Digit2", "Digit3", "Digit4"]) {
      await press(code);
      expect(useViewStore.getState()).toMatchObject({
        editorMode: "split",
        isPresentationMode: false,
        previewConfig: { exportPreview: false }
      });
    }
    await press("KeyF", { shiftKey: true, altKey: true });
    expect(context.formatNote).not.toHaveBeenCalled();
    await press("Backquote", { ctrlKey: true });
    expect(useViewStore.getState().isTerminalOpen).toBe(true);
    useNoteStore.getState().selectNote(draft.id);
    await press("Digit1");
    expect(useViewStore.getState().editorMode).toBe("preview");
  } finally {
    agent.mockRestore();
  }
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
  expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([i18n.t("editor:toolbar.more")]);
  await act(() => buttons[0].click());
  const toggles = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'));
  expect(toggles.map((item) => item.textContent)).toEqual([i18n.t("editor:toolbar.terminal")]);
  await act(() => toggles[0].click());
  expect(useViewStore.getState().isTerminalOpen).toBe(true);
  const items = [
    ["openInDefaultApp", shellIpc.openPath, video.filePath],
    ["fileView.choose", shellIpc.openWith, video.filePath],
    ["contextMenu.showInExplorer", actions.onShowNoteInExplorer, video],
    ["contextMenu.copyRelativePath", actions.onCopyNoteRelativePath, video],
    ["contextMenu.copyAbsolutePath", actions.onCopyNoteAbsolutePath, video],
    ["contextMenu.rename", actions.onRenameNote, video],
    ["contextMenu.duplicate", actions.onDuplicateNote, video],
    ["contextMenu.deleteFile", actions.onDeleteNote, video]
  ] as const;
  for (const [index, [, handler, target]] of items.entries()) {
    await act(() => buttons[0].click());
    const commands = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(commands.map((c) => c.textContent)).toEqual(items.map(([label]) => i18n.t("note:" + label)));
    await act(() => commands[index].click());
    expect(handler).toHaveBeenCalledExactlyOnceWith(target);
  }
  expect(actions.onPushToGitHub).not.toHaveBeenCalled();
});

it("keeps the visible document and its toolbar together through a slow read, cancellation and replacement", async () => {
  const word = file("read.docx");
  const book = file("table.xlsx");
  const previous = file("previous.zip");
  const select = async (target: typeof word) => {
    const notes = [previous, target.id === word.id ? target : word, book];
    const openNoteIds = notes.map((f) => f.id);
    await act(async () => {
      useNoteStore.setState({ notes, openNoteIds, selectedNoteId: target.id });
      root.render(createElement(EditorArea, { notes, openNoteIds, noteId: target.id, hasNote: true }));
    });
  };
  const workers: { onmessage: (msg: { data: object }) => void; terminate: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal(
    "Worker",
    class {
      onmessage = vi.fn();
      terminate = vi.fn();
      postMessage() {
        workers.push(this);
      }
    }
  );
  const slow = deferred<Uint8Array>();
  const read = vi.mocked(fileIpc.readPreview);
  read.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(Uint8Array.of(1));
  const name = () => host.querySelector("[data-file-name]")?.textContent;
  const frame = () => host.querySelector("iframe")!;
  await select(previous);
  const original = host.querySelector("[data-file-unavailable]")!;
  await select(book);
  expect(original.closest("[inert]")).toBeTruthy();
  expect(host.querySelector("[data-workspace-toolbar]")?.closest("[inert]")).toBeTruthy();
  await select(word);
  // Inspect the committed iframe before the DOM schedules its load event.
  act(() => workers[0].onmessage({ data: { html: "<p>First draft</p>" } }));
  expect(frame().srcdoc).toContain("First draft");
  expect(name()).toBe(previous.title);
  expect(original.isConnected).toBe(true);
  const loadedFrame = frame();
  await act(() => {
    loadedFrame.dispatchEvent(new Event("load"));
  });
  expect(name()).toBe(word.title);
  expect(original.isConnected).toBe(false);
  expect(frame()).toBe(loadedFrame);
  expect(host.querySelector("[data-preview-switch], [inert]")).toBeNull();
  await act(async () => slow.resolve(Uint8Array.of(3)));
  expect(workers).toHaveLength(1);
  expect(name()).toBe(word.title);

  read.mockResolvedValueOnce(Uint8Array.of(2));
  await select({ ...word, updatedAt: "2026-01-03" });
  expect(loadedFrame.closest("[inert]")).toBeTruthy();
  act(() => workers[1].onmessage({ data: { html: "<p>New version</p>" } }));
  const replacement = host.querySelectorAll("iframe")[1];
  expect(loadedFrame.isConnected).toBe(true);
  await act(() => {
    replacement.dispatchEvent(new Event("load"));
  });
  expect(loadedFrame.isConnected).toBe(false);
  expect(frame().srcdoc).toContain("New version");
  read.mockRejectedValueOnce(new Error("gone"));
  await select(book);
  expect(name()).toBe(book.title);
  expect(host.querySelector("[data-file-unavailable]")?.textContent).toContain(book.title);
  expect(host.querySelector("[data-preview-switch], iframe")).toBeNull();
});

async function showImage(item = picture, width = 1600, height = 1200) {
  await act(() =>
    root.render(
      createElement(EditorArea, {
        notes: [item],
        noteId: item.id,
        openNoteIds: [item.id],
        hasNote: true
      })
    )
  );
  const img = host.querySelector("img")!;
  const viewport = img.parentElement!;
  Object.defineProperties(img, {
    naturalWidth: { value: width, configurable: true },
    naturalHeight: { value: height, configurable: true }
  });
  const resize = (w: number, h: number) =>
    act(() => {
      const contentRect = new DOMRect(0, 0, w, h);
      viewport.getBoundingClientRect = () => contentRect;
      const observer = observers.get(viewport)!;
      observer.callback(
        [{ target: viewport, contentRect, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }],
        observer
      );
    });
  await resize(800, 600);
  await act(() => {
    img.dispatchEvent(new Event("load"));
  });
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-workspace-toolbar] button"));
  const [minus, percent, plus, fit] = buttons;
  return { img, viewport, resize, buttons, minus, percent, plus, fit };
}

async function chooseOriginalSize(button: HTMLButtonElement) {
  await act(() => button.click());
  const actual = document.querySelector<HTMLElement>('[data-zoom-option="1"]');
  expect(actual).toBeTruthy();
  await act(() => actual!.click());
}

it("fits a picture to the available panel, keeps manual zoom on resize and resets for the next file", async () => {
  const { img, resize, buttons, minus, percent, plus, fit } = await showImage();
  expect(buttons.map((b) => b.ariaLabel)).toEqual([
    i18n.t("editor:image.zoomOut"),
    i18n.t("note:fileView.zoom") + " · " + i18n.t("editor:image.fit"),
    i18n.t("editor:image.zoomIn"),
    i18n.t("editor:image.fit"),
    i18n.t("editor:toolbar.more")
  ]);
  expect(percent.textContent).toBe(i18n.t("note:fileView.auto"));
  expect(img.style.transform).toContain("scale(0.5)");
  await resize(800, 300);
  expect(img.style.transform).toContain("scale(0.25)");
  await chooseOriginalSize(percent);
  await resize(800, 600);
  expect(percent.textContent).toBe("100%");
  await act(() => plus.click());
  expect(percent.textContent).toBe("125%");
  await act(() => minus.click());
  expect(percent.textContent).toBe("100%");
  await act(() => fit.click());
  expect(img.style.transform).toContain("scale(0.5)");
  await act(() => plus.click());
  const next = await showImage(file("icon.svg"), 60, 50);
  expect(next.img.style.transform).toContain("scale(1)");
  expect(img.isConnected).toBe(false);
  await act(() => {
    next.img.dispatchEvent(new Event("error"));
  });
  expect(host.querySelector('[role="status"]')?.textContent).toBe(i18n.t("note:previewFailed"));
  expect(host.querySelectorAll("[data-workspace-toolbar] button")).toHaveLength(1);
});

it("keeps zoom through a watcher refresh of the imported image, but fits a replacement and retries failed loads", async () => {
  const original = await showImage();
  await chooseOriginalSize(original.percent);
  await act(() => {
    original.viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: 600, clientY: 300 }));
  });
  const previousUrl = original.img.src;
  const transform = original.img.style.transform;
  const refreshed = await showImage({ ...picture, updatedAt: "2026-01-03" });
  expect(refreshed.img.src).not.toBe(previousUrl);
  expect(refreshed.percent.textContent).toBe("122%");
  expect(refreshed.img.style.transform).toBe(transform);
  const replaced = await showImage({ ...picture, updatedAt: "2026-01-04" }, 3200, 2400);
  expect(replaced.img.style.transform).toContain("scale(0.25)");
  await act(() => {
    replaced.img.dispatchEvent(new Event("error"));
  });
  expect(host.querySelector("img")).toBeNull();
  const recovered = await showImage({ ...picture, updatedAt: "2026-01-05" });
  expect(recovered.img.style.transform).toContain("scale(0.5)");
});

it("anchors wheel zoom under the pointer, clamps panning and resets with a double click", async () => {
  const { img, viewport, minus, percent, plus } = await showImage();
  await chooseOriginalSize(percent);
  const wheel = new WheelEvent("wheel", { deltaY: -100, clientX: 600, clientY: 300, cancelable: true });
  await act(() => {
    viewport.dispatchEvent(wheel);
  });
  expect(wheel.defaultPrevented).toBe(true);
  expect(percent.textContent).toBe("122%");
  expect(img.style.transform).toContain("translate(-44.");
  await chooseOriginalSize(percent);
  viewport.setPointerCapture = vi.fn();
  const pointer = (type: string, x: number, y: number) =>
    act(() => {
      viewport.dispatchEvent(
        new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: y })
      );
    });
  await pointer("pointerdown", 100, 100);
  await pointer("pointermove", 900, -500);
  expect(img.style.transform).toContain("translate(400px, -300px)");
  await pointer("lostpointercapture", 900, -500);
  await pointer("pointermove", 100, 100);
  expect(img.style.transform).toContain("translate(400px, -300px)");
  await act(() => {
    viewport.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  expect(img.style.transform).toContain("translate(0px, 0px) scale(0.5)");
  await act(() => {
    for (let i = 0; i < 25; i++) plus.click();
  });
  expect(plus.disabled).toBe(true);
  expect(percent.textContent).toBe("800%");
  await act(() => {
    for (let i = 0; i < 25; i++) minus.click();
  });
  expect(minus.disabled).toBe(true);
  expect(percent.textContent).toBe("5%");
});

it("keeps only recent positions, with isolated windows and independent namesake files", () => {
  const first = new ReadingHistory();
  const a = new ReadingPosition();
  a.set("media", 17);
  first.visit("a/demo.wav", a);
  first.visit("b/demo.wav", new ReadingPosition());
  for (let i = 0; i < 126; i++) first.visit("tmp/" + i, new ReadingPosition());
  first.visit("a/demo.wav", a);
  expect(first.lookup("b/demo.wav")?.get("media")).toBeUndefined();
  expect(first.lookup("b/demo.wav")).toBeDefined();
  first.visit("another", new ReadingPosition());
  expect(first.lookup("b/demo.wav")).toBeUndefined();
  expect(first.lookup("a/demo.wav")?.get("media")).toBe(17);
  expect(new ReadingHistory().lookup("a/demo.wav")).toBeUndefined();
});
