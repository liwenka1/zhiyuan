// @vitest-environment jsdom

import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { EditorToolbar } from "@/features/editor/components/editor-toolbar";
import { useNoteHandlers } from "@/features/note-workspace/hooks/use-note-handlers";
import { useShortcutDispatcher } from "@/hooks/use-shortcut-dispatcher";
import { useNoteStore, useWorkspaceStore } from "@/stores";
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
vi.mock("@/ipc", () => ({ workspaceIpc: {}, fileIpc: {}, configIpc: {}, shellIpc: {}, githubIpc: {} }));
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: ReactNode }) => children }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 56,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 56 })),
    measureElement: () => {}
  })
}));

const entries = ["file context menu", "editor toolbar"] as const;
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
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openMenu(entry: (typeof entries)[number]) {
  await act(() => {
    if (entry === "file context menu") {
      const row = container.querySelectorAll("[data-note-item]")[1];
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

it.each(entries)("runs all seven export actions on the target of the %s", async (entry) => {
  const { contextMenu } = zhNote;
  const labels = [
    contextMenu.exportAsHTML,
    contextMenu.exportAsPDF,
    contextMenu.exportAsPDFPages,
    contextMenu.exportAsImage,
    contextMenu.exportAsImagePages,
    contextMenu.copyToWechat,
    contextMenu.copyFullText
  ];
  for (const label of labels) {
    const trigger = await openMenu(entry);
    await act(() => trigger.click());
    const items = exportItems();
    expect(items.map((item) => item.textContent)).toEqual(labels);
    await act(() => items.find((item) => item.textContent === label)!.click());
  }
  const target = entry === "file context menu" ? notes[1] : { ...notes[0], content: draft };
  expect(exporter.exportNote.mock.calls).toEqual(
    ["html", "pdf", "pdf-pages", "image", "image-pages"].map((format) => [target, format])
  );
  expect(exporter.copyToWechat).toHaveBeenCalledExactlyOnceWith(target);
  expect(exporter.copyFullText).toHaveBeenCalledExactlyOnceWith(target);
  expect(useNoteStore.getState().selectedNoteId).toBe(notes[0].id);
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
