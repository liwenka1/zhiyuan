// @vitest-environment jsdom

import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { EditorToolbar } from "@/features/editor/components/editor-toolbar";
import { useNoteHandlers } from "@/features/note-workspace/hooks/use-note-handlers";
import { useShortcutDispatcher } from "@/hooks/use-shortcut-dispatcher";
import { useNoteStore, useWorkspaceStore, useViewStore } from "@/stores";
import i18n from "@/lib/i18n";
import zhNote from "@/locales/zh/note.json";
import zhEditor from "@/locales/zh/editor.json";

const exporter = vi.hoisted(() => ({
  exportNote: vi.fn(),
  copyToWechat: vi.fn(),
  copyFullText: vi.fn(),
  isCopyingFullText: false
}));
vi.mock("@/features/export", () => ({ useNoteExport: () => exporter }));
const read = vi.hoisted(() => vi.fn());
vi.mock("@/ipc", () => ({ workspaceIpc: {}, fileIpc: { read }, configIpc: {}, shellIpc: {}, githubIpc: {} }));
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: ReactNode }) => children }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 56,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 56 })),
    measureElement: () => {}
  })
}));

const entries = ["other file context menu", "current file context menu", "editor toolbar"] as const;
const menuCases = [
  [zhNote.contextMenu.exportAsHTML, "html"],
  [zhNote.contextMenu.exportAsPDF, "pdf"],
  [zhNote.contextMenu.exportAsPDFPages, "pdf-pages"],
  [zhNote.contextMenu.exportAsImage, "image"],
  [zhNote.contextMenu.exportAsImagePages, "image-pages"],
  [zhNote.contextMenu.copyToWechat, "copyToWechat"],
  [zhNote.contextMenu.copyFullText, "copyFullText"]
] as const;
const notes = ["A/index.md", "B/index.md"].map((id) => ({
  id,
  title: "index",
  content: `Content of ${id}`,
  filePath: `/workspace/${id}`
}));
const draft = "Latest editor draft";
const shortcutContext = {
  openSettings: vi.fn(),
  openCreateFolderDialog: vi.fn(),
  openRssImportDialog: vi.fn(),
  openUrlCreateDialog: vi.fn(),
  toggleNoteSearch: vi.fn(),
  formatNote: vi.fn()
};
let container: HTMLDivElement;
let root: Root;

function Menus() {
  useShortcutDispatcher({ context: shortcutContext });
  const { exportActions } = useNoteHandlers({ onOpenRenameDialog: vi.fn(), onOpenCreateNoteDialog: vi.fn() });
  return createElement(
    Fragment,
    null,
    createElement(NoteList, {
      notes,
      selectedNoteId: notes[0].id,
      onSelectNote: useNoteStore.getState().selectNote,
      exportActions
    }),
    createElement(EditorToolbar, { exportActions })
  );
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  await i18n.changeLanguage("zh");
  useWorkspaceStore.setState({ workspacePath: "/workspace" });
  useNoteStore.setState({ notes, selectedNoteId: notes[0].id, editorContent: draft });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(() => root.render(createElement(Menus)));
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  useNoteStore.setState(useNoteStore.getInitialState());
  useViewStore.setState(useViewStore.getInitialState());
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openMenu(entry: (typeof entries)[number]) {
  await act(() => {
    if (entry !== "editor toolbar") {
      const row = container.querySelectorAll("[data-note-item]")[entry === "current file context menu" ? 0 : 1];
      row.querySelector("button")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }));
    } else {
      container.querySelector<HTMLElement>(`button[aria-label="${zhEditor.toolbar.more}"]`)!.click();
    }
  });
  return document.querySelector<HTMLElement>('[data-slot="context-menu-sub-trigger"]')!;
}

function exportItems() {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="context-menu-sub-content"] [role="menuitem"]')];
}

it.each([zhNote.contextMenu.copyFullText, zhNote.contextMenu.exportAsHTML])(
  "loads an unopened document before %s without disturbing the active draft",
  async (label) => {
    const other = notes[1];
    await act(() => {
      useNoteStore.setState({ notes: [notes[0], { ...other, content: "", deferred: { bytes: 123 } }] });
    });
    read.mockResolvedValueOnce({ content: other.content });
    const trigger = await openMenu("other file context menu");
    await act(() => trigger.click());
    await act(() =>
      exportItems()
        .find((item) => item.textContent === label)!
        .click()
    );
    expect(read).toHaveBeenCalledExactlyOnceWith(other.filePath);
    if (label === zhNote.contextMenu.copyFullText) {
      expect(exporter.copyFullText).toHaveBeenCalledWith(expect.objectContaining(other));
    } else {
      expect(exporter.exportNote).toHaveBeenCalledWith(expect.objectContaining(other), "html");
    }
    expect(useNoteStore.getState()).toMatchObject({ selectedNoteId: notes[0].id, editorContent: draft });
  }
);

describe.each(entries)("%s", (entry) => {
  it.each(menuCases)("runs %s on the intended note", async (label, action) => {
    const trigger = await openMenu(entry);
    await act(() => trigger.click());
    const items = exportItems();
    expect(items.map((item) => item.textContent)).toEqual(menuCases.map(([name]) => name));
    await act(() => items.find((item) => item.textContent === label)!.click());
    const target = entry === "other file context menu" ? notes[1] : { ...notes[0], content: draft };
    if (action === "copyFullText" || action === "copyToWechat") {
      expect(exporter[action]).toHaveBeenCalledExactlyOnceWith(target);
    } else {
      expect(exporter.exportNote).toHaveBeenCalledExactlyOnceWith(target, action);
    }
    expect(useNoteStore.getState().selectedNoteId).toBe(notes[0].id);
  });
});

it.each(entries)("keeps editor shortcuts out of keyboard navigation in the %s", async (entry) => {
  const trigger = await openMenu(entry);
  const press = (target: HTMLElement, key: string, options: KeyboardEventInit = {}) =>
    act(() => {
      target.focus();
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...options })
      );
    });

  await press(trigger, "ArrowRight");
  const first = exportItems()[0];
  expect(first.textContent).toBe(zhNote.contextMenu.exportAsHTML);
  await press(first, "F", { code: "KeyF", altKey: true, shiftKey: true });
  expect(shortcutContext.formatNote).not.toHaveBeenCalled();
  await press(first, "Escape");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

const viewItems = () => [...document.querySelectorAll<HTMLElement>('[data-file-more-menu] [role="menuitemcheckbox"]')];

it("keeps frequent Markdown actions in the toolbar and toggles the other views from More", async () => {
  const buttons = [...container.querySelectorAll<HTMLButtonElement>("[data-workspace-toolbar] button")];
  const labels = zhEditor.toolbar;
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
    labels.preview,
    labels.split,
    labels.format,
    labels.toc,
    labels.more
  ]);
  await act(() => buttons[1].click());
  expect(useViewStore.getState().editorMode).toBe("split");
  await openMenu("editor toolbar");
  expect(viewItems().map((item) => item.textContent)).toEqual([
    labels.exportPreview,
    labels.presentation,
    labels.terminal
  ]);
  const toggle = async (label: string) => {
    const item = viewItems().find((el) => el.textContent === label)!;
    await act(() => item.click());
    expect(buttons[4].ariaExpanded).toBe("false");
  };
  await toggle(labels.exportPreview);
  expect(useViewStore.getState().previewConfig.exportPreview).toBe(true);
  expect(buttons[0].ariaPressed).toBe("false");
  expect(buttons[3].disabled).toBe(true);
  await openMenu("editor toolbar");
  expect(viewItems()[0].ariaChecked).toBe("true");
  await toggle(labels.exportPreview);
  expect(useViewStore.getState().editorMode).toBe("edit");
  await openMenu("editor toolbar");
  await toggle(labels.terminal);
  expect(useViewStore.getState().isTerminalOpen).toBe(true);
  await openMenu("editor toolbar");
  expect(viewItems()[2].ariaChecked).toBe("true");
  await toggle(labels.presentation);
  expect(useViewStore.getState().isPresentationMode).toBe(true);
  expect(useViewStore.getState().isTerminalOpen).toBe(false);
  await openMenu("editor toolbar");
  expect(viewItems()[1].ariaChecked).toBe("true");
  expect(viewItems()[2].hasAttribute("data-disabled")).toBe(true);
  await toggle(labels.presentation);
  expect(useViewStore.getState().isPresentationMode).toBe(false);
  expect(useNoteStore.getState().editorContent).toBe(draft);
});

it("keeps the terminal available without offering file actions when there is no active note", async () => {
  await act(() => useNoteStore.setState({ selectedNoteId: null }));
  await openMenu("editor toolbar");
  expect(viewItems().map((item) => item.textContent)).toEqual([zhEditor.toolbar.terminal]);
  expect(document.querySelector('[data-file-more-menu] [role="menuitem"]')).toBeNull();
  await act(() => viewItems()[0].click());
  expect(useViewStore.getState().isTerminalOpen).toBe(true);
});

it("keeps a pinned outline open for Escape and editor clicks and allows explicit dismissal", async () => {
  const buttons = container.querySelectorAll<HTMLButtonElement>("[data-workspace-toolbar] button");
  const [split, toc] = [buttons[1], buttons[3]];
  await act(() => split.click());
  await act(() => toc.click());
  const popup = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
  const pin = popup()!.querySelector("button")!;
  await act(() => pin.click());
  expect(pin.ariaLabel).toBe(zhEditor.toc.unpin);
  const escape = () =>
    act(() => {
      pin.focus();
      pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
  await escape();
  expect(toc.getAttribute("aria-expanded")).toBe("true");
  const editor = container.appendChild(document.createElement("button"));
  editor.setAttribute("data-active-note", "");
  await act(() => {
    editor.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
    editor.focus();
    editor.click();
  });
  expect(toc.getAttribute("aria-expanded")).toBe("true");
  await act(() => pin.click());
  await escape();
  expect(toc.getAttribute("aria-expanded")).toBe("false");
});
