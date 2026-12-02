// @vitest-environment jsdom

import { EditorView } from "@codemirror/view";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Toaster, toast } from "sonner";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { EditorArea } from "@/features/editor/components/editor-area";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { FolderTree } from "@/features/note-workspace/components/folder-tree";
import { MarkdownImportDetailsDialog } from "@/components/app/markdown-import-details";
import type { MarkdownDropResult } from "@/hooks";
import { utilsIpc } from "@/ipc";
import i18n from "@/lib/i18n";
import { useFolderStore, useNoteStore, useViewStore, useWorkspaceStore } from "@/stores";

vi.mock("@/ipc", () => ({
  configIpc: {},
  fileIpc: {},
  folderIpc: {},
  githubIpc: {},
  themeIpc: {},
  utilsIpc: { getPathForFile: vi.fn((file: File) => `/external/${file.name}`) },
  watcherIpc: {},
  workspaceIpc: {}
}));
vi.mock("@/ipc/utils", async () => ({ utilsIpc: (await import("@/ipc")).utilsIpc }));
vi.mock("@/features/editor/components/editor-toolbar", () => ({ EditorToolbar: () => null }));
vi.mock("@/features/editor/components/preview-content", () => ({ PreviewContent: () => null }));
vi.mock("@/features/terminal/components/terminal-panel", () => ({ TerminalPanel: () => null }));

const draft = { id: "draft.md", title: "draft", content: "An unfinished draft" };
const importFiles = vi.fn(
  async (paths: string[], _folderId?: string | null): Promise<MarkdownDropResult> => ({
    importedCount: paths.length,
    skippedCount: 0,
    alreadyInWorkspaceCount: 0,
    importedNoteIds: paths.map((path) => path.slice("/external/".length))
  })
);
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
  host.remove();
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

async function renderEditor(onOpen = vi.fn()) {
  await act(() =>
    root.render(
      createElement(EditorArea, {
        hasNote: true,
        noteId: draft.id,
        notes: [draft],
        openNoteIds: [draft.id],
        onImportExternalMarkdownFiles: importFiles,
        onOpenImportedMarkdownNote: onOpen
      })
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
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(["/external/一.md", "/external/二.MD"]);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("二.MD");
  expect(view.state.doc.toString()).toBe(draft.content);
  expect(toast.success).toHaveBeenCalledWith(
    i18n.t("note:externalDrop.importSuccessWithSkipped", { count: 2, skippedCount: 1 }),
    { description: `illustration.png · ${i18n.t("note:externalDrop.skipReasons.unsupportedType")}` }
  );
});

it("inserts a standalone image into the editor without a Markdown import warning", async () => {
  const view = await renderEditor();
  await dropFiles(view.contentDOM, "image.png");
  expect(view.state.doc.toString()).toBe(draft.content + "![image](/external/image.png)");
  expect(importFiles).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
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

it("imports into the note list without selecting a note and skips files already in the workspace", async () => {
  const onSelectNote = vi.fn();
  await act(() => root.render(createElement(NoteList, { onSelectNote, onImportExternalMarkdownFiles: importFiles })));
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await dropFiles(list, "new.md");
  vi.mocked(utilsIpc.getPathForFile).mockReturnValueOnce("/workspace/draft.md");
  importFiles.mockResolvedValueOnce({
    importedCount: 0,
    skippedCount: 1,
    alreadyInWorkspaceCount: 1,
    skippedFiles: [{ fileName: "draft.md", reason: "alreadyInWorkspace" }],
    importedNoteIds: []
  });
  await dropFiles(list, "draft.md");
  expect(importFiles.mock.calls).toEqual([[["/external/new.md"]], [["/workspace/draft.md"]]]);
  expect(onSelectNote).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(i18n.t("note:externalDrop.importSuccess", { count: 1 }), {
    description: undefined
  });
  expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.alreadyInWorkspace"), {
    description: `draft.md · ${i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace")}`
  });
});

function WorkspaceFolders() {
  const { folders, selectedFolderId, selectFolder, revealFolder } = useFolderStore();
  return createElement(FolderTree, {
    settingsButton: null,
    folders,
    selectedFolderId,
    onSelectFolder: selectFolder,
    onRevealFolder: revealFolder,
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

async function clickViewButton(button: HTMLButtonElement) {
  await act(() => {
    button.focus();
    button.click();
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
    const dragOver = Object.assign(new Event("dragover", { bubbles: true, cancelable: true }), {
      dataTransfer: { types: ["Files"], files: [], dropEffect: "none" }
    });
    await act(() => {
      row.dispatchEvent(dragOver);
    });
    expect(dragOver.dataTransfer.dropEffect).toBe("copy");
    expect(host.querySelector("[data-file-drop-hover]")).toBe(row);
    await dropFiles(row, "article.md", "photo.png");
    expect(importFiles).toHaveBeenLastCalledWith(["/external/article.md"], id);
    expect(toast.success).toHaveBeenLastCalledWith(expect.stringContaining(name), expect.any(Object));
    expect(host.querySelector("[data-file-drop-hover]")).toBeNull();
    expect(host.querySelector("[data-selected-folder]")).toBe(selectedFolder);
  }
  expect(importFiles).toHaveBeenCalledTimes(2);
  expect(useNoteStore.getState().selectedNoteId).toBe(draft.id);
});

it("reveals each import's destination on request, including All Notes for a root drop", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  await dropFiles(namedFolder, "article.md", "photo.png");
  const viewFolder = await findViewButton(i18n.t("note:externalDrop.viewFolder"));
  await dropFiles(allNotes, "root.md");
  const viewAll = await findViewButton(i18n.t("note:externalDrop.viewAllNotes"));
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");

  await act(() => {
    host.querySelector<HTMLButtonElement>("[data-selected-folder]")!.focus();
    useViewStore.getState().setShowFolderSidebar(false);
  });
  await clickViewButton(viewFolder);
  expect(useViewStore.getState().showFolderSidebar).toBe(true);
  expect(host.querySelector("[data-selected-folder]")).toBe(namedFolder);
  expect(document.activeElement).toBe(namedFolder);
  await clickViewButton(viewAll);
  expect(host.querySelector("[data-selected-folder]")).toBe(allNotes);
  expect(document.activeElement).toBe(allNotes);
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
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

it("shows every skip from a mixed drop and keeps its report readable after the toast is dismissed", async () => {
  const { namedFolder, allNotes } = await renderFolders();
  vi.mocked(utilsIpc.getPathForFile).mockImplementationOnce(() => {
    throw new Error("Unreadable file");
  });
  importFiles.mockResolvedValueOnce({
    importedCount: 1,
    skippedCount: 2,
    alreadyInWorkspaceCount: 1,
    skippedFiles: [
      { fileName: "existing.md", reason: "alreadyInWorkspace" },
      { fileName: ".draft.md", reason: "hiddenFile" }
    ]
  });
  await dropFiles(namedFolder, "unreadable.md", "cover.png", "existing.md", ".draft.md", "valid.MD");
  expect(importFiles).toHaveBeenCalledExactlyOnceWith(
    ["/external/existing.md", "/external/.draft.md", "/external/valid.MD"],
    "__all__"
  );
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 4 }));
  const originalToast = details.closest("[data-sonner-toast]")!;
  expect(originalToast.textContent).toContain(i18n.t("note:externalDrop.viewFolder"));
  await dropFiles(allNotes, "new.md", "other.png");
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await clickViewButton(details);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const report = Array.from(dialog.querySelectorAll("li"), (item) => item.textContent);
  expect(report).toEqual([
    "unreadable.md" + i18n.t("note:externalDrop.skipReasons.sourceUnavailable"),
    "cover.png" + i18n.t("note:externalDrop.skipReasons.unsupportedType"),
    "existing.md" + i18n.t("note:externalDrop.skipReasons.alreadyInWorkspace"),
    ".draft.md" + i18n.t("note:externalDrop.skipReasons.hiddenFile")
  ]);
  await act(() => {
    toast.dismiss();
  });
  await vi.waitFor(async () => {
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(originalToast.isConnected).toBe(false);
  });
  expect(dialog.isConnected).toBe(true);
  await act(() => dialog.querySelector<HTMLButtonElement>("button")!.click());
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("reports both reasons when an existing note is dropped with an unsupported file", async () => {
  const { allNotes } = await renderFolders();
  importFiles.mockResolvedValueOnce({
    importedCount: 0,
    skippedCount: 1,
    alreadyInWorkspaceCount: 1,
    skippedFiles: [{ fileName: "existing.md", reason: "alreadyInWorkspace" }]
  });
  await dropFiles(allNotes, "existing.md", "photo.png");
  expect(toast.error).toHaveBeenCalledWith(i18n.t("note:externalDrop.noneImported", { count: 2 }), expect.any(Object));
  expect(toast.info).not.toHaveBeenCalled();
  const details = await findViewButton(i18n.t("note:externalDrop.viewSkipped", { count: 2 }));
  expect(details.closest("[data-sonner-toast]")!.querySelector("button[data-action]")).toBeNull();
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
  await dropFiles(namedFolder, "memo.md", "cover.png", ".draft.md");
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
    "cover.png" + i18n.t("note:externalDrop.skipReasons.unsupportedType"),
    ".draft.md" + i18n.t("note:externalDrop.skipReasons.hiddenFile")
  ]);
  expect(useFolderStore.getState().selectedFolderId).toBe("Writing");
  expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: draft.id, editorContent: draft.content });
});

it("names a standalone unsupported file or a Markdown file without a path on the note list", async () => {
  await act(() => root.render(createElement(NoteList, { onImportExternalMarkdownFiles: importFiles })));
  const list = host.querySelector('[data-slot="scroll-area-viewport"]')!;
  await dropFiles(list, "photo.png");
  expect(toast.error).toHaveBeenLastCalledWith(i18n.t("note:externalDrop.onlyMarkdown"), {
    description: `photo.png · ${i18n.t("note:externalDrop.skipReasons.unsupportedType")}`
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
