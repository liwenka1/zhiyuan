// @vitest-environment jsdom

import { insertDraggedAttachments } from "@/features/editor/hooks/codemirror-extensions/file-drop";
import { EditorView } from "@codemirror/view";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Toaster, toast } from "sonner";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { EditorArea } from "@/features/editor/components/editor-area";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { FolderTree } from "@/features/note-workspace/components/folder-tree";
import { useOpenImportedNote } from "@/features/note-workspace/hooks/use-open-imported-note";
import { MarkdownImportDetailsDialog } from "@/components/app/markdown-import-details";
import { getIndexedExistingNoteIds, type MarkdownDropDestination, type MarkdownDropResult } from "@/hooks";
import type { SkippedWorkspaceFile } from "@shared";
import { fileIpc, utilsIpc, workspaceIpc } from "@/ipc";
import i18n from "@/lib/i18n";
import { getFileFilter, setFileFilter } from "@/stores/use-file-filter";
import { allFiles, notesOnly } from "@/lib/file-filter";
import { useFolderStore, useNoteStore, useViewStore, useWorkspaceStore } from "@/stores";

vi.mock("@/ipc", () => ({
  configIpc: {},
  fileIpc: { canRead: vi.fn(async () => true) },
  folderIpc: {},
  githubIpc: {},
  themeIpc: {},
  utilsIpc: { getPathForFile: vi.fn((file: File) => `/external/${file.name}`) },
  watcherIpc: {},
  workspaceIpc: { importMarkdownFiles: vi.fn() }
}));
vi.mock("@/ipc/utils", async () => ({ utilsIpc: (await import("@/ipc")).utilsIpc }));
vi.mock("@/features/editor/components/editor-toolbar", () => ({ EditorToolbar: () => null }));
vi.mock("@/features/editor/components/preview-content", () => ({ PreviewContent: () => null }));
vi.mock("@/features/terminal/components/terminal-panel", () => ({ TerminalPanel: () => null }));

const draft = { id: "draft.md", title: "draft", content: "An unfinished draft" };
const archivedDraft = { ...draft, id: "Archive/draft.md", filePath: "/workspace/Archive/draft.md" };
const openImportedNote = vi.fn((_noteId: string) => true);
const importFiles = vi.fn(async (paths: string[], folderId?: string | null): Promise<MarkdownDropResult> => {
  const importedNoteIds = paths.map((path) => [folderId, path.slice("/external/".length)].filter(Boolean).join("/"));
  return {
    importedCount: paths.length,
    skippedCount: 0,
    alreadyInWorkspaceCount: 0,
    importedNoteIds: importedNoteIds.filter((id) => /\.md$/i.test(id)),
    importedPaths: importedNoteIds.map((id) => `/workspace/${id}`)
  };
});
let host: HTMLDivElement;
let root: Root;

const hasGetAnimations = "getAnimations" in Element.prototype;
const hasScrollIntoView = "scrollIntoView" in Element.prototype;
beforeAll(() => {
  if (!hasGetAnimations) Element.prototype.getAnimations = () => [];
  if (!hasScrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterAll(() => {
  if (!hasGetAnimations) Reflect.deleteProperty(Element.prototype, "getAnimations");
  if (!hasScrollIntoView) Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

beforeEach(() => {
  // The toast exit animation schedules a removal even if its root is unmounted.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  vi.clearAllMocks();
  vi.spyOn(toast, "success");
  vi.spyOn(toast, "error");
  vi.spyOn(toast, "info");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, "createRange").mockImplementation(() =>
    Object.assign(createRange(), { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() })
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  useWorkspaceStore.setState({ workspacePath: "/workspace" });
  useNoteStore.setState({ selectedNoteId: draft.id, editorContent: draft.content });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  vi.clearAllTimers();
  vi.useRealTimers();
  host.remove();
  localStorage.removeItem("file-filter:/workspace");
  useFolderStore.setState(useFolderStore.getInitialState());
  useNoteStore.setState(useNoteStore.getInitialState());
  useViewStore.setState(useViewStore.getInitialState());
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function dropFiles(target: Element, ...names: string[]) {
  const event = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
    dataTransfer: { types: ["Files"], files: names.map((name) => new File(["fixture"], name)) }
  });
  await act(() => {
    target.dispatchEvent(event);
  });
}

async function hoverFiles(target: Element, ...mimeTypes: string[]) {
  const dataTransfer = {
    types: ["Files"],
    files: [],
    items: mimeTypes.map((type) => ({ kind: "file", type })),
    dropEffect: "none"
  };
  await act(() => {
    target.dispatchEvent(Object.assign(new Event("dragover", { bubbles: true, cancelable: true }), { dataTransfer }));
  });
  return dataTransfer;
}

function mockExistingNoteDrop(...ids: string[]) {
  const skippedFiles: SkippedWorkspaceFile[] = ids.map((id, index) => {
    const sourceRoot = index === 0 ? "/workspace-alias" : "/workspace";
    vi.mocked(utilsIpc.getPathForFile).mockReturnValueOnce(`${sourceRoot}/${id}`);
    return { fileName: id.slice(id.lastIndexOf("/") + 1), reason: "alreadyInWorkspace", existingNoteId: id };
  });
  importFiles.mockResolvedValueOnce({
    importedCount: 0,
    skippedCount: ids.length,
    alreadyInWorkspaceCount: ids.length,
    skippedFiles,
    existingNoteIds: getIndexedExistingNoteIds(
      skippedFiles,
      new Set(useNoteStore.getState().notes.map((note) => note.id))
    )
  });
}

async function renderEditor(
  onOpen = vi.fn(),
  importDestination?: MarkdownDropDestination,
  onOpenImportedNote?: (noteId: string, path: string) => void,
  activeDraft = draft
) {
  await act(() =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement(EditorArea, {
          hasNote: true,
          noteId: activeDraft.id,
          notes: [activeDraft],
          openNoteIds: [activeDraft.id],
          importDestination,
          onImportExternalMarkdownFiles: importFiles,
          onAutoOpenImportedNote: onOpen,
          onOpenImportedNote
        }),
        onOpenImportedNote && createElement(Toaster, { duration: Infinity })
      )
    )
  );
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  vi.spyOn(view, "posAtCoords").mockReturnValue(view.state.doc.length);
  return view;
}

it("imports a mixed Markdown drop once, opens the last imported note and preserves the active draft", async () => {
  const onOpen = vi.fn();
  const view = await renderEditor(onOpen);
  await dropFiles(view.contentDOM, "一.md", "illustration.png", "二.MD");
  expect(importFiles).toHaveBeenCalledExactlyOnceWith([
    "/external/一.md",
    "/external/illustration.png",
    "/external/二.MD"
  ]);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("二.MD");
  expect(view.state.doc.toString()).toBe(draft.content);
  expect(toast.success).toHaveBeenCalledWith(
    i18n.t("note:externalDrop.importSuccess", { count: 3 }),
    expect.objectContaining({
      action: expect.objectContaining({ label: i18n.t("note:showOtherFiles") })
    })
  );
});

it("opens the indexed workspace note only on request from an editor drop and still opens fresh imports automatically", async () => {
  const onOpenImported = vi.fn();
  const onOpenExisting = vi.fn();
  useNoteStore.setState({ notes: [draft, archivedDraft] });
  const view = await renderEditor(onOpenImported, undefined, onOpenExisting);
  mockExistingNoteDrop(archivedDraft.id);
  await dropFiles(view.contentDOM, "draft.md");
  const open = await findViewButton(i18n.t("note:externalDrop.openExistingNote"));
  expect(onOpenImported).not.toHaveBeenCalled();
  expect(onOpenExisting).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe(draft.content);
  await clickViewButton(open);
  expect(onOpenExisting).toHaveBeenCalledExactlyOnceWith(archivedDraft.id, archivedDraft.filePath);

  await dropFiles(view.contentDOM, "new.md");
  expect(onOpenImported).toHaveBeenCalledExactlyOnceWith("new.md");
  expect(onOpenExisting).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.importSuccess", { count: 1 }), {
    description: undefined
  });
});

it("still opens a fresh import when the editor had no active note", async () => {
  useNoteStore.setState({ selectedNoteId: null, editorContent: "" });
  const onOpen = vi.fn();
  await act(() =>
    root.render(
      createElement(EditorArea, { onAutoOpenImportedNote: onOpen, onImportExternalMarkdownFiles: importFiles })
    )
  );
  await dropFiles(host.firstElementChild!, "first.md");
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("first.md");
});

function attachmentResult(...ids: string[]) {
  return {
    importedCount: ids.length,
    importedPaths: ids.map((id) => "/workspace/" + id),
    attachmentIds: ids,
    skippedCount: 0,
    skippedFiles: [],
    alreadyInWorkspaceCount: 0,
    renamedFiles: []
  };
}

it("copies standalone images beside the active document and inserts a relative reference", async () => {
  vi.mocked(workspaceIpc.importMarkdownFiles).mockResolvedValueOnce(attachmentResult("image.png"));
  const view = await renderEditor(undefined, { id: "Writing", name: "Writing" });
  await hoverFiles(view.contentDOM, "image/png");
  expect(host.textContent).not.toContain(i18n.t("note:externalDrop.hoverDestination", { folder: "Writing" }));
  await dropFiles(view.contentDOM, "image.png");
  expect(workspaceIpc.importMarkdownFiles).toHaveBeenCalledExactlyOnceWith(["/external/image.png"], "/workspace");
  expect(view.state.doc.toString()).toBe(draft.content + "![image](./image.png)");
  await vi.waitFor(() => {
    expect(useNoteStore.getState().notes.filter((n) => n.id === "image.png")).toHaveLength(1);
  });
  expect(importFiles).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

it("inserts the saved names in order, including existing workspace links and escaped syntax", async () => {
  useNoteStore.setState({ selectedNoteId: archivedDraft.id });
  const saved = attachmentResult("Archive/a[b] #1 (1).png");
  saved.attachmentIds.push("docs/100%.pdf");
  vi.mocked(workspaceIpc.importMarkdownFiles).mockResolvedValueOnce(saved);
  const view = await renderEditor(undefined, undefined, undefined, archivedDraft);
  await dropFiles(view.contentDOM, "a[b] #1.png", "100%.pdf");
  expect(workspaceIpc.importMarkdownFiles).toHaveBeenCalledWith(expect.any(Array), "/workspace/Archive");
  expect(view.state.doc.toString()).toBe(
    draft.content + "![a\\[b\\] #1 (1)](./a%5Bb%5D%20%231%20%281%29.png)\n[100%.pdf](../docs/100%25.pdf)"
  );
});

it("only inserts existing attachments in the visible editor and never copies them", async () => {
  const view = await renderEditor();
  vi.spyOn(view.dom, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 0, 100, 100));
  const event = {
    activatorEvent: new MouseEvent("pointerdown", { clientX: 5, clientY: 10 }),
    delta: { x: 100, y: 0 }
  };
  await act(() => {
    expect(insertDraggedAttachments(["image.png", "folder/file.pdf"], event)).toBe(true);
    expect(insertDraggedAttachments(["image.png"], { ...event, delta: { x: 400, y: 0 } })).toBe(false);
  });
  expect(view.state.doc.toString()).toBe(draft.content + "![image](./image.png)\n[file.pdf](./folder/file.pdf)");
  expect(workspaceIpc.importMarkdownFiles).not.toHaveBeenCalled();
});

it("does not insert a late drop into a different workspace or note", async () => {
  let finish!: () => void;
  vi.mocked(workspaceIpc.importMarkdownFiles).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(attachmentResult("image.png"));
      })
  );
  const view = await renderEditor();
  await dropFiles(view.contentDOM, "image.png");
  await act(async () => {
    useWorkspaceStore.setState({ revision: 7 });
    finish();
  });
  expect(view.state.doc.toString()).toBe(draft.content);
  expect(useNoteStore.getState().notes).toHaveLength(0);
});

it("previews the editor import folder for a mixed native drag and clears it on leave or drop", async () => {
  const destination = { id: "Writing", name: "写作 {{count}}" };
  const onOpen = vi.fn();
  const view = await renderEditor(onOpen, destination);
  const hint = i18n.t("note:externalDrop.hoverDestination", { folder: destination.name });
  await hoverFiles(view.contentDOM, "image/png", "text/markdown");
  expect(host.querySelector('[role="status"]')?.textContent).toBe(hint);
  expect(utilsIpc.getPathForFile).not.toHaveBeenCalled();
  await act(() => {
    view.contentDOM.dispatchEvent(new Event("dragleave", { bubbles: true }));
  });
  expect(host.textContent).not.toContain(hint);
  await hoverFiles(view.contentDOM, "application/octet-stream");
  expect(host.textContent).toContain(hint);
  await dropFiles(view.contentDOM, "fresh.MD", "cover.png");
  expect(host.textContent).not.toContain(hint);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("fresh.MD");
  expect(toast.success).toHaveBeenCalledWith(
    i18n.t("note:externalDrop.importSuccess", {
      context: "folder",
      count: 2,
      folder: destination.name
    }),
    expect.any(Object)
  );
});

it("clears the import hint on Escape or resumed pointer movement when a native drag ends without a leave event", async () => {
  const view = await renderEditor(undefined, { id: "Archive", name: "Archive" });
  const hint = i18n.t("note:externalDrop.hoverDestination", { folder: "Archive" });
  for (const event of [new KeyboardEvent("keydown", { key: "Escape" }), new Event("pointermove")]) {
    await hoverFiles(view.contentDOM, "text/markdown");
    expect(host.textContent).toContain(hint);
    await act(() => {
      window.dispatchEvent(event);
    });
    expect(host.textContent).not.toContain(hint);
  }
  expect(importFiles).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe(draft.content);
});

it.each(["周报", "周报-{{savedName}}"])(
  "shows both literal names for %s and opens the saved copy from an editor drop",
  async (stem) => {
    const onOpen = vi.fn();
    const view = await renderEditor(onOpen);
    const renamed = { originalName: `${stem}.MD`, savedName: `${stem} (2).MD` };
    importFiles.mockResolvedValueOnce({
      importedCount: 1,
      skippedCount: 0,
      importedNoteIds: [`Archive/${renamed.savedName}`],
      renamedFiles: [renamed]
    });

    await dropFiles(view.contentDOM, renamed.originalName);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.importSuccess", { count: 1 }), {
      description: `${renamed.originalName} · ${i18n.t("note:externalDrop.savedAs", { savedName: renamed.savedName })}`
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(`Archive/${renamed.savedName}`);
    expect(view.state.doc.toString()).toBe(draft.content);
  }
);

it("accepts another drop during import and opens the most recently dropped note", async () => {
  let finishFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  importFiles.mockImplementationOnce(async () => {
    await first;
    return { importedCount: 1, skippedCount: 0, alreadyInWorkspaceCount: 0, importedNoteIds: ["first.md"] };
  });
  const onOpen = vi.fn();
  const view = await renderEditor(onOpen);
  await dropFiles(view.contentDOM, "first.md");
  await dropFiles(view.contentDOM, "second.md");
  await act(async () => {
    finishFirst();
  });
  expect(importFiles.mock.calls).toEqual([[["/external/first.md"]], [["/external/second.md"]]]);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("second.md");
});

it.each(["switch notes", "start presenting", "finish presenting"] as const)(
  "leaves the editor alone when I %s during an import and offers to open the saved copy",
  async (action) => {
    let finish!: (result: MarkdownDropResult) => void;
    importFiles.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    useNoteStore.setState({ notes: [draft, archivedDraft] });
    const onAutoOpen = vi.fn();
    const onOpenFromReceipt = vi.fn();
    const view = await renderEditor(onAutoOpen, undefined, onOpenFromReceipt);
    await dropFiles(view.contentDOM, "article.md");
    await act(() => {
      if (action === "switch notes") useNoteStore.getState().selectNote(archivedDraft.id);
      else useViewStore.getState().enterPresentationMode();
    });
    if (action === "finish presenting") await act(() => useViewStore.getState().exitPresentationMode());
    await act(() => {
      finish({
        importedCount: 1,
        skippedCount: 0,
        importedNoteIds: ["article.md"],
        importedPaths: ["/workspace/article.md"]
      });
    });
    expect(onAutoOpen).not.toHaveBeenCalled();
    expect(onOpenFromReceipt).not.toHaveBeenCalled();
    expect(useNoteStore.getState().selectedNoteId).toBe(action === "switch notes" ? archivedDraft.id : draft.id);
    expect(useViewStore.getState().isPresentationMode).toBe(action === "start presenting");
    expect(toast.success).toHaveBeenCalledWith(
      i18n.t("note:externalDrop.importSuccess", { count: 1 }),
      expect.anything()
    );

    if (action === "start presenting") await act(() => useViewStore.getState().exitPresentationMode());
    await clickViewButton(await findViewButton(i18n.t("note:externalDrop.openNote")));
    expect(onOpenFromReceipt).toHaveBeenCalledExactlyOnceWith("article.md", "/workspace/article.md");
  }
);

it("opens new and already-indexed note-list drops from their respective receipts", async () => {
  const onSelectNote = vi.fn();
  const onOpenFromList = vi.fn();
  useNoteStore.setState({ notes: [draft, archivedDraft] });
  await act(() =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement(NoteList, {
          onSelectNote,
          onOpenImportedNote: onOpenFromList,
          onImportExternalMarkdownFiles: importFiles
        }),
        createElement(Toaster, { duration: Infinity })
      )
    )
  );
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await dropFiles(list, "new.md");
  const openButton = await findViewButton(i18n.t("note:externalDrop.openNote"));
  mockExistingNoteDrop(archivedDraft.id);
  await dropFiles(list, "draft.md");
  const existing = await findViewButton(i18n.t("note:externalDrop.openExistingNote"));
  expect(importFiles.mock.calls).toEqual([[["/external/new.md"]], [["/workspace-alias/Archive/draft.md"]]]);
  expect(onSelectNote).not.toHaveBeenCalled();
  expect(onOpenFromList).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.importSuccess", { count: 1 }), {
    description: undefined,
    action: { label: i18n.t("note:externalDrop.openNote"), onClick: expect.any(Function) }
  });
  expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.alreadyInWorkspace"), {
    description: `draft.md · ${i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace")}`,
    action: { label: i18n.t("note:externalDrop.openExistingNote"), onClick: expect.any(Function) }
  });
  await clickViewButton(openButton);
  await clickViewButton(existing);
  expect(onOpenFromList.mock.calls).toEqual([
    ["new.md", "/workspace/new.md"],
    [archivedDraft.id, archivedDraft.filePath]
  ]);
});

it("keeps the original destination on the note-list receipt after the selected folder changes", async () => {
  const renderList = (importDestination: MarkdownDropDestination) =>
    act(() => root.render(createElement(NoteList, { importDestination, onImportExternalMarkdownFiles: importFiles })));
  const writing = { id: "Writing", name: "Writing" };
  const workspaceRoot = { id: null, name: i18n.t("sidebar:workspaceRoot") };
  let finishImport!: (result: MarkdownDropResult) => void;
  importFiles.mockReturnValueOnce(
    new Promise<MarkdownDropResult>((resolve) => {
      finishImport = resolve;
    })
  );
  await renderList(writing);
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await hoverFiles(list, "text/plain");
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    i18n.t("note:externalDrop.hoverDestination", { folder: writing.name })
  );
  await dropFiles(list, "first.md");
  await renderList(workspaceRoot);
  await act(() => finishImport({ importedCount: 1, skippedCount: 0 }));
  expect(toast.success).toHaveBeenCalledWith(
    i18n.t("note:externalDrop.importSuccess", { context: "folder", count: 1, folder: writing.name }),
    expect.any(Object)
  );
  await hoverFiles(list, "application/pdf");
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    i18n.t("note:externalDrop.hoverDestination", { folder: workspaceRoot.name })
  );
  await hoverFiles(list);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    i18n.t("note:externalDrop.hoverDestination", { folder: workspaceRoot.name })
  );
  await dropFiles(list, "second.md");
  expect(toast.success).toHaveBeenLastCalledWith(
    i18n.t("note:externalDrop.importSuccess", { context: "folder", count: 1, folder: workspaceRoot.name }),
    expect.any(Object)
  );
});

function WorkspaceFolders() {
  const { folders, selectedFolderId, selectFolder, revealFolder } = useFolderStore();
  const onOpenImportedNote = useOpenImportedNote(openImportedNote);
  return createElement(FolderTree, {
    folders,
    selectedFolderId,
    onSelectFolder: selectFolder,
    onRevealFolder: revealFolder,
    onOpenImportedNote,
    onImportExternalMarkdownFiles: importFiles
  });
}

async function renderFolders() {
  useFolderStore.setState({
    selectedFolderId: "Writing",
    folders: [
      { id: "Writing", name: "Writing" },
      { id: "__all__", name: "__all__" }
    ]
  });
  await act(() =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement(WorkspaceFolders),
        createElement(MarkdownImportDetailsDialog),
        createElement(Toaster, { duration: Infinity })
      )
    )
  );
  const rows = Array.from(host.querySelectorAll("button"));
  const namedFolder = rows.find((row) => row.textContent.includes("__all__"))!;
  const allNotes = rows.find((row) => row.textContent.includes(i18n.t("sidebar:allNotes")))!;
  return { namedFolder, allNotes };
}

async function findViewButton(label: string) {
  return act(() =>
    vi.waitFor(() => {
      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-sonner-toast] button"));
      const button = buttons.find((candidate) => candidate.textContent === label);
      if (!button) throw new Error(`Missing import action: ${label}`);
      return button;
    })
  );
}

async function finishDismissal() {
  // Let both dismissal frames and their microtasks settle before running the exit timer.
  await act(() => vi.advanceTimersByTimeAsync(50));
  await act(() => vi.runOnlyPendingTimersAsync());
}

async function clickViewButton(button: HTMLButtonElement) {
  await act(() => {
    button.focus();
    button.click();
  });
}

async function typeNoteFilter(input: HTMLInputElement, text: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("highlights and imports into the hovered folder or workspace root while leaving the active note and folder selected", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  const selectedFolder = host.querySelector("[data-selected-folder]");
  expect(selectedFolder?.textContent).toContain("Writing");
  for (const [row, id, name] of [
    [namedFolder, "__all__", "__all__"],
    [allNotes, null, i18n.t("sidebar:workspaceRoot")]
  ] as const) {
    const originalLabel = row.textContent;
    const transfer = await hoverFiles(row, "text/markdown");
    expect(transfer.dropEffect).toBe("copy");
    expect(host.querySelector("[data-file-drop-hover]")).toBe(row);
    expect(row.textContent).toBe(name);
    expect(row.getAttribute("aria-label")).toBe(i18n.t("note:externalDrop.hoverDestination", { folder: name }));
    await dropFiles(row, "article.md", "photo.png");
    expect(importFiles).toHaveBeenLastCalledWith(["/external/article.md", "/external/photo.png"], id);
    expect(toast.success).toHaveBeenLastCalledWith(expect.stringContaining(name), expect.any(Object));
    expect(host.querySelector("[data-file-drop-hover]")).toBeNull();
    expect(row.textContent).toBe(originalLabel);
    expect(host.querySelector("[data-selected-folder]")).toBe(selectedFolder);
  }
  expect(importFiles).toHaveBeenCalledTimes(2);
  expect(useNoteStore.getState().selectedNoteId).toBe(draft.id);
});

it("moves the highlight when the previous folder's hovered count is removed before dragleave", async () => {
  const { allNotes, namedFolder } = await renderFolders();
  const count = allNotes.querySelector(".tabular-nums")!;
  const label = namedFolder.querySelector(".truncate")!;
  const dataTransfer = { types: ["Files"], files: [], items: [{ kind: "file", type: "text/markdown" }] };
  const drag = (type: string, target: Element, relatedTarget: Element | null) =>
    act(() => {
      target.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer, relatedTarget })
      );
    });
  await drag("dragenter", count, null);
  expect(count.isConnected).toBe(false);
  await drag("dragenter", namedFolder, count);
  expect(Array.from(host.querySelectorAll("[data-file-drop-hover]"))).toEqual([namedFolder]);
  await drag("dragenter", label, namedFolder);
  await drag("dragleave", namedFolder, label);
  expect(host.querySelector("[data-file-drop-hover]")).toBe(namedFolder);
  await dropFiles(label, "new.md");
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(["/external/new.md"], "__all__");
  expect(host.querySelector("[data-file-drop-hover]")).toBeNull();
});

it.each(["current", "changed"])(
  "checks the %s workspace before opening an existing note from a folder receipt",
  async (workspace) => {
    useNoteStore.setState({ notes: [draft, archivedDraft] });
    const { namedFolder } = await renderFolders();
    mockExistingNoteDrop(archivedDraft.id);
    await dropFiles(namedFolder, "draft.md");
    const open = await findViewButton(i18n.t("note:externalDrop.openExistingNote"));
    expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
    expect(fileIpc.canRead).not.toHaveBeenCalled();
    if (workspace === "changed") {
      await act(async () => {
        await useWorkspaceStore.getState().setWorkspacePath("/other-workspace");
      });
      await clickViewButton(open);
      expect(fileIpc.canRead).not.toHaveBeenCalled();
      expect(openImportedNote).not.toHaveBeenCalled();
      expect(toast.info).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.noteUnavailable"));
    } else {
      await clickViewButton(open);
      expect(fileIpc.canRead).toHaveBeenCalledExactlyOnceWith(archivedDraft.filePath);
      expect(openImportedNote).toHaveBeenCalledExactlyOnceWith(archivedDraft.id);
      expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
    }
  }
);

it("omits the open action for an unindexed workspace note even when another note has the same filename", async () => {
  useNoteStore.setState({ notes: [draft] });
  const { namedFolder } = await renderFolders();
  mockExistingNoteDrop(archivedDraft.id);
  await dropFiles(namedFolder, "draft.md");
  expect(toast.info).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.alreadyInWorkspace"), {
    description: `draft.md · ${i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace")}`
  });
  expect(openImportedNote).not.toHaveBeenCalled();
});

it("keeps an unindexed batch in its skip report without offering a picker", async () => {
  useNoteStore.setState({ notes: [draft] });
  const { allNotes } = await renderFolders();
  mockExistingNoteDrop(archivedDraft.id, "Ignored/draft.md");
  await dropFiles(allNotes, "draft.md", "draft.md");
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 2 }));
  expect(details.closest("[data-sonner-toast]")!.querySelector("button[data-action]")).toBeNull();
});

it("reveals each import's destination on request, including All Notes for a root drop", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  await dropFiles(namedFolder, "article.md", "photo.png");
  const viewFolder = await findViewButton(i18n.t("note:showOtherFiles"));
  expect(getFileFilter("/workspace")).toEqual(notesOnly);
  await dropFiles(allNotes, "root.md");
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");

  await act(() => {
    host.querySelector<HTMLButtonElement>("[data-selected-folder]")!.focus();
    useViewStore.getState().setShowFolderSidebar(false);
  });
  await clickViewButton(viewFolder);
  expect(getFileFilter("/workspace")).toEqual(allFiles);
  expect(useViewStore.getState().showFolderSidebar).toBe(true);
  expect(host.querySelector("[data-selected-folder]")).toBe(namedFolder);
  expect(document.activeElement).toBe(namedFolder);
  await clickViewButton(viewAll);
  expect(host.querySelector("[data-selected-folder]")).toBe(allNotes);
  expect(document.activeElement).toBe(allNotes);
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("offers to clear a restrictive filter after a Markdown import without changing it automatically", async () => {
  const filter = { ...allFiles, pinnedOnly: true };
  setFileFilter("/workspace", filter);
  const { namedFolder } = await renderFolders();
  await dropFiles(namedFolder, "new.md");
  const showAll = await findViewButton(i18n.t("note:showOtherFiles"));
  expect(getFileFilter("/workspace")).toEqual(filter);
  await clickViewButton(showAll);
  expect(getFileFilter("/workspace")).toEqual(allFiles);
});

it("can reveal a document whose original modification date is outside the active range", async () => {
  const filter = { ...allFiles, modified: "today" as const };
  setFileFilter("/workspace", filter);
  importFiles.mockResolvedValueOnce({
    importedCount: 1,
    skippedCount: 0,
    importedPaths: ["/workspace/Writing/old.pdf"],
    importedMetadata: [{ updatedAt: "2000-01-01T00:00:00Z" }]
  });
  const { namedFolder } = await renderFolders();
  await dropFiles(namedFolder, "old.pdf");
  const showAll = await findViewButton(i18n.t("note:showOtherFiles"));
  expect(getFileFilter("/workspace")).toEqual(filter);
  await clickViewButton(showAll);
  expect(getFileFilter("/workspace")).toEqual(allFiles);
});

it("offers no folder action when the whole drop is skipped or fails", async () => {
  const { namedFolder } = await renderFolders();
  importFiles.mockResolvedValueOnce({
    importedCount: 0,
    skippedCount: 1,
    alreadyInWorkspaceCount: 1,
    skippedFiles: [{ fileName: "existing.md", reason: "alreadyInWorkspace" }],
    importedNoteIds: []
  });
  await dropFiles(namedFolder, "existing.md");
  expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.alreadyInWorkspace"), {
    description: expect.stringContaining("existing.md")
  });
  importFiles.mockRejectedValueOnce(new Error("The destination was removed"));
  await dropFiles(namedFolder, "article.md");
  expect(toast.error).toHaveBeenCalledWith(i18n.t("note:externalDrop.dropFailed"), { description: undefined });
  expect(toast.success).not.toHaveBeenCalled();
  expect(host.querySelector("button[data-action]")).toBeNull();
});

it("opens the saved copy from its own folder receipt even after a later drop", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  importFiles.mockResolvedValueOnce({
    importedCount: 1,
    skippedCount: 0,
    importedNoteIds: ["__all__/report (2).MD"],
    importedPaths: ["/workspace/__all__/report (2).MD"],
    renamedFiles: [{ originalName: "report.MD", savedName: "report (2).MD" }]
  });
  await dropFiles(namedFolder, "report.MD", "cover.exe");
  const firstOpen = await findViewButton(i18n.t("note:externalDrop.openNote"));
  const firstReceipt = firstOpen.closest("[data-sonner-toast]")!;
  expect(firstReceipt.textContent).toContain(i18n.t("note:externalDrop.viewFolder"));
  expect(firstReceipt.textContent).toContain(i18n.t("note:externalDrop.viewImportDetails"));
  await dropFiles(allNotes, "root.md");
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  const secondOpen = viewAll.closest("[data-sonner-toast]")!.querySelector<HTMLButtonElement>("button[data-action]")!;
  expect(secondOpen.textContent).toBe(i18n.t("note:externalDrop.openNote"));
  expect(openImportedNote).not.toHaveBeenCalled();
  await clickViewButton(firstOpen);
  await clickViewButton(secondOpen);
  expect(openImportedNote.mock.calls).toEqual([["__all__/report (2).MD"], ["root.md"]]);
  expect(vi.mocked(fileIpc.canRead).mock.calls).toEqual([["/workspace/__all__/report (2).MD"], ["/workspace/root.md"]]);
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
});

it.each([1, 2])("offers only folder navigation when none of %i imported notes can open", async (importedCount) => {
  const { allNotes } = await renderFolders();
  importFiles.mockResolvedValueOnce({
    importedCount,
    importedNoteIds: [],
    skippedCount: 0,
    importedPaths: ["/workspace/one.md", "/workspace/two.md"].slice(0, importedCount)
  });
  await dropFiles(allNotes, ...["one.md", "two.md"].slice(0, importedCount));
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  expect(Array.from(viewAll.closest("[data-sonner-toast]")!.querySelectorAll("button"))).toEqual([viewAll]);
});

it("opens the chosen saved copy from the original batch when a middle copy never loaded", async () => {
  useWorkspaceStore.setState({ workspacePath: "C:\\Notes" });
  const { namedFolder, allNotes } = await renderFolders();
  const names = ["周报 (1).MD", "missing.md", "周报 (2).MD"];
  const paths = names.map((name) => "C:\\Notes\\__all__\\" + name);
  importFiles.mockResolvedValueOnce({
    importedCount: 3,
    skippedCount: 0,
    importedPaths: paths,
    importedNoteIds: ["__all__/周报 (1).MD", "__all__/周报 (2).MD"],
    renamedFiles: [
      { originalName: "周报.MD", savedName: names[0] },
      { originalName: "周报.MD", savedName: names[2] }
    ]
  });
  await dropFiles(namedFolder, "周报.MD", "missing.md", "周报.MD", "cover.exe");
  const choose = await findViewButton(i18n.t("note:externalDrop.chooseNote"));
  const receipt = choose.closest("[data-sonner-toast]")!;
  expect(receipt.textContent).toContain(i18n.t("note:externalDrop.viewFolder"));
  expect(receipt.textContent).toContain(i18n.t("note:externalDrop.viewImportDetails"));
  await dropFiles(allNotes, "later.md");
  await clickViewButton(choose);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector("h2")?.textContent).toBe(i18n.t("note:externalDrop.chooseNoteTitle", { count: 3 }));
  const rows = Array.from(dialog.querySelectorAll<HTMLButtonElement>("li button"));
  expect(rows.map((row) => row.querySelector("span")?.textContent)).toEqual(names);
  expect(rows[1].disabled).toBe(true);
  expect(rows[1].textContent).toContain(i18n.t("note:externalDrop.unavailableInPicker"));
  expect(openImportedNote).not.toHaveBeenCalled();
  await act(() => {
    toast.dismiss();
  });
  const editor = host.appendChild(document.createElement("textarea"));
  openImportedNote.mockImplementationOnce(() => {
    editor.focus();
    return true;
  });
  await clickViewButton(rows[2]);
  await act(() => vi.waitFor(() => expect(openImportedNote).toHaveBeenCalledExactlyOnceWith("__all__/周报 (2).MD")));
  expect(dialog.isConnected).toBe(false);
  expect(document.activeElement).toBe(editor);
  expect(fileIpc.canRead).toHaveBeenCalledExactlyOnceWith(paths[2]);
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
});

it("matches original and saved filenames and uses Enter only for a single available result after composition", async () => {
  const { namedFolder } = await renderFolders();
  const originalName = "Café.md";
  const savedNames = ["Café (1).md", "missing.md", "Café (2).md", "agenda.md"];
  const ids = savedNames.map((name) => "__all__/" + name);
  importFiles.mockResolvedValueOnce({
    importedCount: ids.length,
    skippedCount: 0,
    importedPaths: ids.map((id) => "/workspace/" + id),
    importedNoteIds: [ids[0], ids[2], ids[3]],
    renamedFiles: [savedNames[0], savedNames[2]].map((savedName) => ({ originalName, savedName }))
  });
  await dropFiles(namedFolder, originalName, "missing.md", originalName, "agenda.md", "cover.exe");
  await clickViewButton(await findViewButton(i18n.t("note:externalDrop.chooseNote")));
  const dialog = document.querySelector('[role="dialog"]')!;
  const input = dialog.querySelector<HTMLInputElement>('input[type="search"]')!;
  const visibleNames = () =>
    Array.from(dialog.querySelectorAll("li button span:first-child"), (span) => span.textContent);
  const enter = (options: KeyboardEventInit = {}) =>
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options }));
    });
  expect(input.getAttribute("aria-label")).toBe(i18n.t("note:externalDrop.filterNotes"));
  await typeNoteFilter(input, "  CAFE\u0301.MD  ");
  expect(visibleNames()).toEqual([savedNames[0], savedNames[2]]);
  expect(dialog.querySelector("h2")?.textContent).toBe(i18n.t("note:externalDrop.chooseNoteTitle", { count: 2 }));
  await enter();
  for (const query of ["cover.exe", "__all__"]) {
    await typeNoteFilter(input, query);
    expect(visibleNames()).toEqual([]);
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(i18n.t("note:externalDrop.noMatchingNotes"));
    await enter();
  }
  await typeNoteFilter(input, "missing");
  expect(dialog.querySelector<HTMLButtonElement>("li button")?.disabled).toBe(true);
  await enter();
  await typeNoteFilter(input, " ");
  expect(visibleNames()).toEqual(savedNames);
  await typeNoteFilter(input, "(2).MD");
  expect(visibleNames()).toEqual([savedNames[2]]);
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  await enter();
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await enter({ isComposing: true });
  await enter({ keyCode: 229 });
  await enter({ repeat: true });
  expect(dialog.hasAttribute("data-open")).toBe(true);
  expect(fileIpc.canRead).not.toHaveBeenCalled();
  await enter();
  await act(() => vi.waitFor(() => expect(openImportedNote).toHaveBeenCalledExactlyOnceWith(ids[2])));
  expect(fileIpc.canRead).toHaveBeenCalledExactlyOnceWith("/workspace/" + ids[2]);
});

it("clears a cancelled note-list filter for the next batch and preserves the active draft", async () => {
  const onOpenFromList = vi.fn();
  await act(() =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement(NoteList, { onImportExternalMarkdownFiles: importFiles, onOpenImportedNote: onOpenFromList }),
        createElement(MarkdownImportDetailsDialog),
        createElement(Toaster, { duration: Infinity })
      )
    )
  );
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await dropFiles(list, "first.md", "second.md");
  const firstAction = await findViewButton(i18n.t("note:externalDrop.chooseNote"));
  await clickViewButton(firstAction);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(Array.from(dialog.querySelectorAll("li"), (row) => row.textContent)).toEqual(["first.md", "second.md"]);
  await typeNoteFilter(dialog.querySelector("input")!, "first");
  await clickViewButton(dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button')!);
  await finishDismissal();
  expect(dialog.isConnected).toBe(false);
  expect(firstAction.isConnected).toBe(false);
  await dropFiles(list, "third.md", "fourth.md");
  await clickViewButton(await findViewButton(i18n.t("note:externalDrop.chooseNote")));
  const nextDialog = document.querySelector('[role="dialog"]')!;
  expect(nextDialog.querySelector("input")?.value).toBe("");
  expect(Array.from(nextDialog.querySelectorAll("li"), (row) => row.textContent)).toEqual(["third.md", "fourth.md"]);
  await clickViewButton(nextDialog.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button')!);
  expect(onOpenFromList).not.toHaveBeenCalled();
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it.each(["imported", "existing"])(
  "rejects a selection from the %s note picker after closing and reopening the same workspace",
  async (kind) => {
    const { allNotes } = await renderFolders();
    if (kind === "existing") {
      useNoteStore.setState({ notes: [draft, archivedDraft] });
      mockExistingNoteDrop(draft.id, archivedDraft.id);
      await dropFiles(allNotes, "draft.md", "draft.md");
    } else {
      await dropFiles(allNotes, "first.md", "second.md");
    }
    const label = kind === "existing" ? "note:externalDrop.chooseExistingNote" : "note:externalDrop.chooseNote";
    await clickViewButton(await findViewButton(i18n.t(label)));
    const pick = document.querySelector<HTMLButtonElement>('[role="dialog"] li button')!;
    await act(async () => {
      await useWorkspaceStore.getState().setWorkspacePath(null);
      await useWorkspaceStore.getState().setWorkspacePath("/workspace");
      useWorkspaceStore.getState().setLoading(false);
    });
    await clickViewButton(pick);
    await act(() =>
      vi.waitFor(() => expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.noteUnavailable")))
    );
    expect(fileIpc.canRead).not.toHaveBeenCalled();
    expect(openImportedNote).not.toHaveBeenCalled();
  }
);

it("does not show existing notes from a batch receipt after switching workspaces", async () => {
  useNoteStore.setState({ notes: [draft, archivedDraft] });
  const { allNotes } = await renderFolders();
  mockExistingNoteDrop(draft.id, archivedDraft.id);
  await dropFiles(allNotes, "draft.md", "draft.md");
  const choose = await findViewButton(i18n.t("note:externalDrop.chooseExistingNote"));
  await act(async () => {
    await useWorkspaceStore.getState().setWorkspacePath("/other-workspace");
  });
  await clickViewButton(choose);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(toast.info).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.noteUnavailable"));
  expect(fileIpc.canRead).not.toHaveBeenCalled();
});

it("does not open a note from an earlier workspace session or navigate when the note is unavailable", async () => {
  const { allNotes, namedFolder } = await renderFolders();
  await dropFiles(namedFolder, "missing.md");
  const missing = await findViewButton(i18n.t("note:externalDrop.openNote"));
  openImportedNote.mockReturnValueOnce(false);
  await clickViewButton(missing);
  expect(openImportedNote).toHaveBeenCalledExactlyOnceWith("__all__/missing.md");
  expect(toast.info).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.noteUnavailable"));

  await dropFiles(allNotes, "later.md");
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  const stale = viewAll.closest("[data-sonner-toast]")!.querySelector<HTMLButtonElement>("button[data-action]")!;
  await act(async () => {
    await useWorkspaceStore.getState().setWorkspacePath(null);
    await useWorkspaceStore.getState().setWorkspacePath("/workspace");
    useWorkspaceStore.getState().setLoading(false);
  });
  await clickViewButton(stale);
  expect(openImportedNote).toHaveBeenCalledTimes(1);
  expect(toast.info).toHaveBeenCalledTimes(2);
  expect(toast.info).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.noteUnavailable"));
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("keeps the draft open when the copy disappears or the workspace changes during the disk check", async () => {
  const { allNotes, namedFolder } = await renderFolders();
  await dropFiles(allNotes, "vanishing.md");
  vi.mocked(fileIpc.canRead).mockResolvedValueOnce(false);
  await clickViewButton(await findViewButton(i18n.t("note:externalDrop.openNote")));
  expect(openImportedNote).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.noteUnavailable"));

  await dropFiles(namedFolder, "pending.md");
  const viewFolder = await findViewButton(i18n.t("note:externalDrop.viewFolder"));
  const open = viewFolder.closest("[data-sonner-toast]")!.querySelector<HTMLButtonElement>("button[data-action]")!;
  let resolveReadCheck!: (readable: boolean) => void;
  vi.mocked(fileIpc.canRead).mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        resolveReadCheck = resolve;
      })
  );
  await clickViewButton(open);
  expect(fileIpc.canRead).toHaveBeenLastCalledWith("/workspace/__all__/pending.md");
  await act(async () => {
    await useWorkspaceStore.getState().setWorkspacePath("/different");
    resolveReadCheck(true);
  });
  expect(openImportedNote).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledTimes(2);
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it.each(["another receipt", "another note"])("respects a newer choice of %s during a slow open", async (choice) => {
  const { namedFolder, allNotes } = await renderFolders();
  await dropFiles(namedFolder, "slow.md");
  const first = await findViewButton(i18n.t("note:externalDrop.openNote"));
  await dropFiles(allNotes, "latest.md");
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  let finish!: (readable: boolean) => void;
  vi.mocked(fileIpc.canRead).mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  await clickViewButton(first);
  if (choice === "another receipt") {
    await clickViewButton(
      viewAll.closest("[data-sonner-toast]")!.querySelector<HTMLButtonElement>("button[data-action]")!
    );
  } else {
    await act(() => useNoteStore.setState({ selectedNoteId: "manual.md" }));
  }
  await act(async () => finish(true));
  expect(openImportedNote.mock.calls).toEqual(choice === "another receipt" ? [["latest.md"]] : []);
  expect(toast.info).not.toHaveBeenCalled();
});

it("shows every skip from a mixed drop and keeps its report readable after the toast is dismissed", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  vi.mocked(utilsIpc.getPathForFile).mockImplementationOnce(() => {
    throw new Error("Unreadable file");
  });
  importFiles.mockResolvedValueOnce({
    importedCount: 1,
    skippedCount: 2,
    alreadyInWorkspaceCount: 1,
    existingNoteIds: ["existing.md"],
    skippedFiles: [
      { fileName: "existing.md", reason: "alreadyInWorkspace", existingNoteId: "existing.md" },
      { fileName: ".draft.md", reason: "hiddenFile" }
    ]
  });
  await dropFiles(namedFolder, "unreadable.md", "cover.exe", "existing.md", ".draft.md", "valid.MD");
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(
    ["/external/existing.md", "/external/.draft.md", "/external/valid.MD"],
    "__all__"
  );
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 4 }));
  const originalToast = details.closest("[data-sonner-toast]")!;
  expect(originalToast.querySelector("button[data-action]")?.textContent).toBe(i18n.t("note:externalDrop.viewFolder"));
  await dropFiles(allNotes, "new.md", "other.png");
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await clickViewButton(details);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const report = Array.from(dialog.querySelectorAll("li"), (item) => item.textContent);
  expect(report).toEqual([
    "unreadable.md" + i18n.t("note:externalDrop.skipReasons.sourceUnavailable"),
    "cover.exe" + i18n.t("note:externalDrop.skipReasons.unsupportedType"),
    "existing.md" + i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace"),
    ".draft.md" + i18n.t("note:externalDrop.skipReasons.hiddenFile")
  ]);
  await act(() => {
    toast.dismiss();
  });
  await finishDismissal();
  expect(originalToast.isConnected).toBe(false);
  expect(dialog.isConnected).toBe(true);
  await act(() => dialog.querySelector<HTMLButtonElement>("button")!.click());
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("reports both reasons when an existing note is dropped with an unsupported file", async () => {
  useNoteStore.setState({ notes: [draft, archivedDraft] });
  const { allNotes } = await renderFolders();
  mockExistingNoteDrop(archivedDraft.id);
  await dropFiles(allNotes, "draft.md", "photo.exe");
  expect(toast.error).toHaveBeenCalledWith(i18n.t("note:externalDrop.noneImported", { count: 2 }), expect.any(Object));
  expect(toast.info).not.toHaveBeenCalled();
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 2 }));
  expect(details.closest("[data-sonner-toast]")!.querySelector("button[data-action]")).toBeNull();
});

it("filters same-named existing notes by relative path and keeps each drop in the skip report", async () => {
  const clientDraft = { ...draft, id: "Clients/2026/draft.md" };
  useNoteStore.setState({ notes: [draft, clientDraft, archivedDraft] });
  const { allNotes } = await renderFolders();
  mockExistingNoteDrop(archivedDraft.id, "Ignored/missing.md", clientDraft.id, archivedDraft.id);
  await dropFiles(allNotes, "draft.md", "missing.md", "draft.md", "draft.md");
  const choose = await findViewButton(i18n.t("note:externalDrop.chooseExistingNote"));
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 4 }));
  expect(details.closest("[data-sonner-toast]")).toBe(choose.closest("[data-sonner-toast]"));
  await clickViewButton(details);
  const report = document.querySelector('[role="dialog"]')!;
  const reason = i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace");
  expect(Array.from(report.querySelectorAll("li"), (row) => row.textContent)).toEqual(
    ["draft.md", "missing.md", "draft.md", "draft.md"].map((name) => name + reason)
  );
  await clickViewButton(report.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button')!);
  await finishDismissal();
  expect(report.isConnected).toBe(false);
  await clickViewButton(choose);
  const picker = document.querySelector('[role="dialog"]')!;
  const rows = () => Array.from(picker.querySelectorAll<HTMLButtonElement>("li button"));
  expect(rows().map((row) => row.textContent)).toEqual([archivedDraft.id, clientDraft.id]);
  await typeNoteFilter(picker.querySelector('input[type="search"]')!, "clients/2026");
  expect(rows().map((row) => row.textContent)).toEqual([clientDraft.id]);
  expect(fileIpc.canRead).not.toHaveBeenCalled();
  await clickViewButton(rows()[0]);
  await act(() => vi.waitFor(() => expect(openImportedNote).toHaveBeenCalledExactlyOnceWith(clientDraft.id)));
  expect(fileIpc.canRead).toHaveBeenCalledExactlyOnceWith("/workspace/Clients/2026/draft.md");
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
});

it("lets a user cancel a multi-file drop with just one indexed existing note", async () => {
  useNoteStore.setState({ notes: [archivedDraft, draft] });
  const { namedFolder } = await renderFolders();
  mockExistingNoteDrop(archivedDraft.id, "Ignored/draft.md");
  await dropFiles(namedFolder, "draft.md", "draft.md");
  await clickViewButton(await findViewButton(i18n.t("note:externalDrop.chooseExistingNote")));
  const picker = document.querySelector('[role="dialog"]')!;
  expect(Array.from(picker.querySelectorAll("li button"), (row) => row.textContent)).toEqual([archivedDraft.id]);
  await clickViewButton(picker.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button')!);
  await finishDismissal();
  expect(picker.isConnected).toBe(false);
  expect(fileIpc.canRead).not.toHaveBeenCalled();
  expect(openImportedNote).not.toHaveBeenCalled();
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
});

it("passes a native folder and its sibling Markdown together to the importer", async () => {
  await act(() => root.render(createElement(NoteList, { onImportExternalMarkdownFiles: importFiles })));
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await act(() => {
    list.dispatchEvent(
      Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
        dataTransfer: {
          types: ["Files"],
          files: [new File([], "guide.md"), new File([], "guide.assets")],
          items: [{ webkitGetAsEntry: () => ({ isDirectory: true, name: "guide.assets" }) }]
        }
      })
    );
  });
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(["/external/guide.md", "/external/guide.assets"]);
});

it("imports standalone attachments into the list without opening a note", async () => {
  await act(() =>
    root.render(
      createElement(NoteList, { onImportExternalMarkdownFiles: importFiles, onOpenImportedNote: openImportedNote })
    )
  );
  await dropFiles(host.querySelector('[data-slot="scroll-area-viewport"]')!, "封面.png", "guide.pdf");
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(["/external/封面.png", "/external/guide.pdf"]);
  expect(openImportedNote).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

it("lists each saved name when several files are renamed in the same drop", async () => {
  const { namedFolder } = await renderFolders();
  const renamedFiles = [
    { originalName: "report.md", savedName: "report (1).md" },
    { originalName: "report.md", savedName: "report (2).md" }
  ];
  importFiles.mockResolvedValueOnce({ importedCount: 2, skippedCount: 0, renamedFiles });
  await dropFiles(namedFolder, "report.md", "report.md");
  const details = await findViewButton(i18n.t("note:externalDrop.viewRenamed", { count: 2 }));
  expect(details.closest("[data-sonner-toast]")!.textContent).toContain(i18n.t("note:externalDrop.viewFolder"));
  await clickViewButton(details);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector("h2")?.textContent).toBe(i18n.t("note:externalDrop.renamedTitle", { count: 2 }));
  expect(Array.from(dialog.querySelectorAll("li"), (el) => el.textContent)).toEqual(
    renamedFiles.map(({ originalName, savedName }) => originalName + i18n.t("note:externalDrop.savedAs", { savedName }))
  );
});

it("keeps rename mappings and skip reasons together for the originating drop", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  importFiles.mockResolvedValueOnce({
    importedCount: 1,
    skippedCount: 1,
    renamedFiles: [{ originalName: "memo.md", savedName: "memo (3).md" }],
    skippedFiles: [{ fileName: ".draft.md", reason: "hiddenFile" }]
  });
  await dropFiles(namedFolder, "memo.md", "cover.exe", ".draft.md");
  const details = await findViewButton(i18n.t("note:externalDrop.viewImportDetails"));
  const receipt = details.closest("[data-sonner-toast]")!;
  expect(receipt.textContent).toContain(
    i18n.t("note:externalDrop.importSuccessWithSkipped", {
      context: "folder",
      count: 1,
      skippedCount: 2,
      folder: "__all__"
    })
  );
  expect(receipt.textContent).toContain(i18n.t("note:externalDrop.viewFolder"));
  await dropFiles(allNotes, "later.md");
  await clickViewButton(details);

  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector("h2")?.textContent).toBe(i18n.t("note:externalDrop.importDetailsTitle"));
  const sections = Array.from(dialog.querySelectorAll("section"));
  expect(sections.map((section) => section.querySelector("h3")?.textContent)).toEqual([
    i18n.t("note:externalDrop.renamedTitle", { count: 1 }),
    i18n.t("note:externalDrop.skippedTitle", { count: 2 })
  ]);
  expect(Array.from(sections[0].querySelectorAll("li"), (el) => el.textContent)).toEqual([
    "memo.md" + i18n.t("note:externalDrop.savedAs", { savedName: "memo (3).md" })
  ]);
  expect(Array.from(sections[1].querySelectorAll("li"), (el) => el.textContent)).toEqual([
    "cover.exe" + i18n.t("note:externalDrop.skipReasons.unsupportedType"),
    ".draft.md" + i18n.t("note:externalDrop.skipReasons.hiddenFile")
  ]);
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("names a standalone unsupported file or a Markdown file without a path on the note list", async () => {
  await act(() => root.render(createElement(NoteList, { onImportExternalMarkdownFiles: importFiles })));
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await dropFiles(list, "photo.exe");
  expect(toast.error).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.unsupported"), {
    description: `photo.exe · ${i18n.t("note:externalDrop.skipReasons.unsupportedType")}`
  });
  vi.mocked(utilsIpc.getPathForFile).mockReturnValueOnce("");
  await dropFiles(list, "missing.md");
  expect(toast.error).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.dropFailed"), {
    description: `missing.md · ${i18n.t("note:externalDrop.skipReasons.sourceUnavailable")}`
  });
  expect(importFiles).not.toHaveBeenCalled();
});

it("discards an import error that arrives after switching workspaces", async () => {
  const { namedFolder } = await renderFolders();
  let failImport!: (error: Error) => void;
  importFiles.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        failImport = reject;
      })
  );
  await dropFiles(namedFolder, "article.md");
  await act(async () => {
    await useWorkspaceStore.getState().setWorkspacePath("/other-workspace");
    failImport(new Error("The old workspace closed during import"));
  });
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

it.each([
  ["its folder was deleted", () => useFolderStore.getState().deleteFolder("__all__")],
  [
    "the workspace was closed and reopened",
    async () => {
      await useWorkspaceStore.getState().setWorkspacePath(null);
      await useWorkspaceStore.getState().setWorkspacePath("/workspace");
      useWorkspaceStore.getState().setLoading(false);
    }
  ]
] as const)("keeps the current selection when %s after an import", async (_reason, invalidateDestination) => {
  const { namedFolder } = await renderFolders();
  await dropFiles(namedFolder, "article.md");
  const action = await findViewButton(i18n.t("note:externalDrop.viewFolder"));
  await act(invalidateDestination);
  await clickViewButton(action);
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
  expect(useViewStore.getState().folderRevealRequest).toBe(0);
  expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.destinationUnavailable"));
});
