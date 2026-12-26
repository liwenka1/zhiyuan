// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import "@/lib/i18n";
import { useViewStore } from "@/stores/use-view-store";
import { FolderTree } from "@/features/note-workspace/components/folder-tree";

it("reveals and focuses the selected folder on each search request", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  const scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", { value: scrollIntoView, configurable: true });
  const search = document.body.appendChild(document.createElement("input"));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const previousView = useViewStore.getState();

  try {
    search.focus();
    useViewStore.setState({ showFolderSidebar: true, folderRevealRequest: 0 });
    await act(() =>
      root.render(
        createElement(FolderTree, {
          settingsButton: null,
          folders: [{ id: "reports", name: "Reports" }],
          selectedFolderId: "reports"
        })
      )
    );
    const selectedFolder = container.querySelector("[data-selected-folder]");
    expect(selectedFolder?.textContent).toContain("Reports");
    expect(document.activeElement).toBe(search);
    scrollIntoView.mockClear();

    await act(() => useViewStore.getState().revealFolderSidebar());
    expect(document.activeElement).toBe(selectedFolder);
    search.focus();
    await act(() => useViewStore.getState().revealFolderSidebar());
    expect(document.activeElement).toBe(selectedFolder);

    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.contexts).toEqual([selectedFolder, selectedFolder]);
    expect(useViewStore.getState().showFolderSidebar).toBe(true);

    await act(() => useViewStore.getState().setShowFolderSidebar(false));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    search.focus();
    await act(() => useViewStore.getState().revealFolderSidebar());
    expect(scrollIntoView).toHaveBeenCalledTimes(3);
    expect(useViewStore.getState().showFolderSidebar).toBe(true);
    expect(document.activeElement).toBe(selectedFolder);
  } finally {
    await act(() => root.unmount());
    container.remove();
    search.remove();
    useViewStore.setState(previousView);
    if (original) Object.defineProperty(Element.prototype, "scrollIntoView", original);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    vi.unstubAllGlobals();
  }
});

it("expands ancestors to reveal a nested RSS folder and offers actions on its own row", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onUpdateRss = vi.fn();
  const onUnsubscribeRss = vi.fn();
  const subscription = { id: "Reading/Topics/Feed", path: "/workspace/Reading/Topics/Feed", isRss: true };

  try {
    await act(() =>
      root.render(
        createElement(FolderTree, {
          settingsButton: null,
          folders: [
            { id: "Reading", name: "Reading", path: "/workspace/Reading" },
            { id: "Reading/Topics", name: "Topics", path: "/workspace/Reading/Topics" },
            { ...subscription, name: "Feed" }
          ],
          selectedFolderId: subscription.id,
          onUpdateRss,
          onUnsubscribeRss
        })
      )
    );
    const row = container.querySelector<HTMLElement>("[data-selected-folder]")!;
    expect(row.dataset.folderId).toBe(subscription.id);
    expect(row.getAttribute("aria-description")).toBe(subscription.id);
    expect(container.querySelector("button[title]")).toBeNull();
    expect(container.querySelectorAll('[data-slot="context-menu-trigger"]')).toHaveLength(3);

    const openSubscriptions = async () => {
      await act(() => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
      const actions = Array.from(document.querySelectorAll<HTMLElement>('[data-slot="context-menu-item"]'));
      return actions.filter((action) => action.textContent?.includes("订阅"));
    };

    const updateItems = await openSubscriptions();
    await act(() => updateItems[0].click());
    expect(onUpdateRss).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(subscription));

    const unsubscribeItems = await openSubscriptions();
    await act(() => unsubscribeItems[1].click());
    expect(onUnsubscribeRss).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(subscription));
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("selects with the row, toggles only with the arrow and recurses with Alt+arrow click", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onSelectFolder = vi.fn();
  const row = (id: string) => container.querySelector<HTMLButtonElement>(`[data-folder-id="${id}"]`);
  const click = (button: Element, options: MouseEventInit = {}) =>
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, ...options }));
    });

  try {
    await act(() =>
      root.render(
        createElement(FolderTree, {
          settingsButton: null,
          folders: ["a", "a/b", "a/b/c", "a/d", "a/d/e", "other", "other/f"].map((id) => ({ id, name: id })),
          selectedFolderId: "other",
          onSelectFolder
        })
      )
    );
    const parent = row("a")!;
    const arrow = parent.parentElement!.querySelector("button[aria-label]")!;
    expect(parent.hasAttribute("aria-expanded")).toBe(false);
    expect(arrow.getAttribute("aria-expanded")).toBe("false");

    await click(arrow, { altKey: true });
    expect(row("a/b/c")).toBeTruthy();
    expect(row("a/d/e")).toBeTruthy();
    expect(row("other/f")).toBeNull();
    expect(row("a/b/c")?.hasAttribute("aria-expanded")).toBe(false);

    await click(arrow, { detail: 2 });
    expect(row("a/b")).toBeNull();
    await click(arrow, { detail: 3 });
    expect(row("a/b/c")).toBeTruthy();
    await click(arrow, { altKey: true });
    expect(row("a/b")).toBeNull();
    expect(row("other")?.getAttribute("aria-current")).toBe("true");
    expect(onSelectFolder).not.toHaveBeenCalled();

    await click(parent);
    expect(onSelectFolder).toHaveBeenCalledExactlyOnceWith("a");
    expect(row("a/b")).toBeNull();
    await click(parent, { detail: 2 });
    expect(row("a/b")).toBeNull();

    await click(arrow);
    expect(arrow.getAttribute("aria-expanded")).toBe("true");
    await click(parent.querySelector("svg")!);
    await click(parent.querySelector(".truncate")!, { detail: 3 });
    expect(row("a/b")).toBeTruthy();
    expect(row("a/d/e")).toBeNull();
    await click(row("a/b")!, { altKey: true });
    expect(row("a/b/c")).toBeNull();
    expect(onSelectFolder).toHaveBeenLastCalledWith("a/b");
    onSelectFolder.mockClear();
    await click(row("a/b")!.parentElement!.querySelector("button[aria-label]")!);
    expect(row("a/b/c")).toBeTruthy();
    await click(arrow);
    expect(row("a/b")).toBeNull();
    expect(onSelectFolder).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("marks only the visible collapsed ancestor and never changes the selected folder", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onSelectFolder = vi.fn();
  const row = (id: string) => container.querySelector<HTMLButtonElement>(`[data-folder-id="${id}"]`)!;
  const toggle = (id: string) =>
    act(() => row(id).parentElement!.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
  const marked = () =>
    Array.from(container.querySelectorAll<HTMLElement>("[data-contains-selection]"), (item) => item.dataset.folderId);
  const folders = ["a", "a/b", "a/b/c", "a/bb", "a/bb/c", "other"].map((id) => ({ id, name: id.split("/").at(-1)! }));
  const render = (selectedFolderId: string | null) =>
    act(() =>
      root.render(createElement(FolderTree, { settingsButton: null, folders, selectedFolderId, onSelectFolder }))
    );
  try {
    await render("a/bb/c");
    expect(marked()).toEqual([]);
    expect(row("a/bb/c").getAttribute("aria-current")).toBe("true");
    await toggle("a/bb");
    expect(marked()).toEqual(["a/bb"]);
    expect(row("a/bb").getAttribute("aria-description")).toContain("a/bb/c");
    expect(container.querySelector("[aria-current=true]")).toBeNull();
    await toggle("a");
    expect(marked()).toEqual(["a"]);
    await toggle("a");
    expect(marked()).toEqual(["a/bb"]);
    await toggle("a/bb");
    expect(marked()).toEqual([]);
    expect(row("a/bb/c").getAttribute("aria-current")).toBe("true");
    await toggle("a");
    await render(null);
    expect(marked()).toEqual([]);
    expect(row("").getAttribute("aria-current")).toBe("true");
    expect(onSelectFolder).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
