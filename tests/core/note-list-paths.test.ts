// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import "@/lib/i18n";
import { NoteList } from "@/features/note-workspace/components/note-list";
import { useNoteData } from "@/features/note-workspace/hooks/use-note-data";

vi.mock("@/stores", () => {
  const notes = ["Notes/A/index.md", "Notes/B/index.md", "Notes/A/unique.md"].map((id) => ({
    id,
    title: id.endsWith("index.md") ? "index" : "unique",
    filePath: `/workspace/${id}`,
    folderId: id.slice(0, id.lastIndexOf("/")),
    updatedAt: "2026-11-29T10:00:00Z"
  }));
  const noteState = { notes, playingNoteIds: [] };
  const folderState = {
    folders: [
      { id: "Notes", name: "Notes" },
      { id: "Notes/A", name: "A" },
      { id: "Notes/B", name: "B" }
    ],
    selectedFolderId: "Notes",
    includeChildren: true
  };
  const workspaceState = { workspacePath: "/workspace" };
  return {
    useNoteStore: (select: (state: typeof noteState) => unknown) => select(noteState),
    useFolderStore: (select: (state: typeof folderState) => unknown) => select(folderState),
    useWorkspaceStore: (select: (state: typeof workspaceState) => unknown) => select(workspaceState)
  };
});
vi.mock("@/components/app", () => ({ DropHoverMask: () => null }));
vi.mock("@/hooks", () => ({
  useExternalMarkdownDrop: () => ({ isFileDropHover: false, isImportingExternal: false, dragHandlers: {} })
}));
vi.mock("@/ipc", () => ({ workspaceIpc: {} }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 56,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 56 })),
    measureElement: () => {}
  })
}));

it("shows the shortest distinguishing folder for same-titled files and keeps the full accessible description", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onSelectNote = vi.fn();

  function SelectedNotes() {
    const { formattedNotes } = useNoteData();
    return createElement(NoteList, { notes: formattedNotes, onSelectNote });
  }

  try {
    await act(() => root.render(createElement(SelectedNotes)));
    const rows = container.querySelectorAll<HTMLElement>("[data-note-item]");
    expect(rows).toHaveLength(3);
    expect(container.querySelector("button[title], button [title]")).toBeNull();
    expect(container.textContent).not.toContain("Notes");
    expect(rows[0].textContent).toContain("A · ");
    expect(rows[1].textContent).toContain("B · ");
    expect(rows[0].querySelector("button")?.getAttribute("aria-description")).toBe("Notes/A/index.md");
    expect(rows[1].querySelector("button")?.getAttribute("aria-description")).toBe("Notes/B/index.md");
    expect(rows[2].textContent).toContain("unique");
    expect(rows[2].textContent).not.toContain("A");
    expect(container.querySelector('button[aria-pressed="true"]')).not.toBeNull();

    await act(() => rows[1].querySelector("button")!.click());
    expect(onSelectNote).toHaveBeenCalledExactlyOnceWith("Notes/B/index.md");
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
