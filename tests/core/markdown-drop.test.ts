// @vitest-environment jsdom

import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { EditorArea } from "@/features/editor/components/editor-area";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { FolderTree } from "@/features/note-workspace/components/folder-tree";
import { utilsIpc } from "@/ipc";
import i18n from "@/lib/i18n";
import { useNoteStore, useWorkspaceStore } from "@/stores";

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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/editor/components/editor-toolbar", () => ({ EditorToolbar: () => null }));
vi.mock("@/features/editor/components/preview-content", () => ({ PreviewContent: () => null }));
vi.mock("@/features/terminal/components/terminal-panel", () => ({ TerminalPanel: () => null }));

const draft = { id: "draft.md", title: "draft", content: "An unfinished draft" };
const importFiles = vi.fn(async (paths: string[]) => ({
  importedCount: paths.length,
  skippedCount: 0,
  alreadyInWorkspaceCount: 0,
  importedNoteIds: paths.map((path) => path.slice("/external/".length))
}));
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
  useNoteStore.setState({ selectedNoteId: draft.id });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  useNoteStore.setState(useNoteStore.getInitialState());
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
    i18n.t("note:externalDrop.importSuccessWithSkipped", { count: 2, skippedCount: 1 })
  );
});

it("inserts a standalone image into the editor without a Markdown import warning", async () => {
  const view = await renderEditor();
  await dropFiles(view.contentDOM, "image.png");
  expect(view.state.doc.toString()).toBe(draft.content + "![image](/external/image.png)");
  expect(importFiles).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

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
    importedNoteIds: []
  });
  await dropFiles(list, "draft.md");
  expect(importFiles.mock.calls).toEqual([[["/external/new.md"]], [["/workspace/draft.md"]]]);
  expect(onSelectNote).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith(i18n.t("note:externalDrop.alreadyInWorkspace"));
});

it("highlights and imports into the hovered folder or workspace root while leaving the active note and folder selected", async () => {
  const onImport = vi.fn(async (paths: string[], _folderId: string | null) => ({
    importedCount: paths.length,
    skippedCount: 0
  }));
  const onSelectFolder = vi.fn();
  await act(() =>
    root.render(
      createElement(FolderTree, {
        settingsButton: null,
        selectedFolderId: "Writing",
        folders: [
          { id: "Writing", name: "Writing" },
          { id: "__all__", name: "__all__" }
        ],
        onSelectFolder,
        onImportExternalMarkdownFiles: onImport
      })
    )
  );
  const rows = Array.from(host.querySelectorAll("button"));
  const namedFolder = rows.find((row) => row.textContent.includes("__all__"))!;
  const allNotes = rows.find((row) => row.textContent.includes(i18n.t("sidebar:allNotes")))!;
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
    expect(onImport).toHaveBeenLastCalledWith(["/external/article.md"], id);
    expect(toast.success).toHaveBeenLastCalledWith(expect.stringContaining(name));
    expect(host.querySelector("[data-file-drop-hover]")).toBeNull();
    expect(host.querySelector("[data-selected-folder]")).toBe(selectedFolder);
  }
  expect(onImport).toHaveBeenCalledTimes(2);
  expect(onSelectFolder).not.toHaveBeenCalled();
  expect(useNoteStore.getState().selectedNoteId).toBe(draft.id);
});
