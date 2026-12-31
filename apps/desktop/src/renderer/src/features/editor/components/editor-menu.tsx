import { useState, type ReactNode } from "react";
import type { EditorView } from "@codemirror/view";
import { Copy, Scissors, ClipboardPaste, TextSelect, MessageSquarePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { menuSchema, isMenuItem } from "@shared/menu";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  openKeyboardMenu
} from "@/components/ui/context-menu";
import { openFileCollaboration } from "@/features/collaboration/entry";
import { canShareFile } from "@/features/collaboration/scope-plan";
import { useNoteStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked } from "@/stores/note-store/operation-guard";

const icons = { copy: Copy, cut: Scissors, paste: ClipboardPaste, selectAll: TextSelect };
const commands = menuSchema
  .find((group) => group.id === "edit")!
  .items.filter(isMenuItem)
  .flatMap((item) => {
    const id = item.id;
    return id === "copy" || id === "cut" || id === "paste" || id === "selectAll"
      ? [{ id, label: item.label, shortcut: item.shortcut }]
      : [];
  });
export function EditorMenu({
  view,
  file,
  markdown,
  children
}: {
  view: EditorView | null;
  file: string;
  markdown?: boolean;
  children: ReactNode;
}) {
  const { i18n } = useTranslation();
  const [selection, setSelection] = useState<EditorView["state"]>();
  const range = selection?.selection.main;
  const any = selection?.selection.ranges.some((r) => !r.empty);
  const lang = i18n.language.startsWith("zh") ? "zh" : "en";
  function matches(editor: EditorView) {
    return (
      selection &&
      editor.dom.isConnected &&
      !editor.dom.closest("[inert]") &&
      useNoteStore.getState().selectedNoteId === file &&
      !useWorkspaceStore.getState().isLoading &&
      editor.state.doc === selection.doc &&
      editor.state.selection.eq(selection.selection)
    );
  }
  function edit(command: keyof typeof icons) {
    if (!view || !matches(view)) return;
    if ((command === "paste" || command === "cut") && (view.state.readOnly || isEditingBlocked())) return;
    view.focus();
    if (command === "selectAll") view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    else void window.api.window.edit(command);
  }
  return (
    <ContextMenu
      onOpenChange={(open) => {
        setSelection(open ? view?.state : undefined);
      }}
    >
      <ContextMenuTrigger
        asChild
        className="select-text"
        onKeyDown={(event) => {
          if (
            !view ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          const rect = view.coordsAtPos(view.state.selection.main.head);
          openKeyboardMenu(
            view.contentDOM,
            rect ? DOMRect.fromRect({ x: rect.left, y: rect.top, height: rect.bottom - rect.top }) : undefined
          );
        }}
      >
        <div className="h-full">{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent finalFocus={() => view?.contentDOM}>
        {commands.map(({ id, label, shortcut }) => {
          const Icon = icons[id];
          return (
            <ContextMenuItem
              key={id}
              data-editor-action={id}
              disabled={
                !selection ||
                ((id === "cut" || id === "paste") && selection.readOnly) ||
                ((id === "cut" || id === "copy") && !any)
              }
              onClick={() => edit(id)}
            >
              <Icon />
              {label[lang]}
              <ContextMenuShortcut>{shortcut?.[/mac/i.test(navigator.userAgent) ? "mac" : "win"]}</ContextMenuShortcut>
            </ContextMenuItem>
          );
        })}
        {markdown && canShareFile(file) && selection?.selection.ranges.length === 1 && range && !range.empty && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              data-collaborate-selection
              onClick={() => {
                if (view && matches(view))
                  openFileCollaboration([file], { from: range.from, text: view.state.sliceDoc(range.from, range.to) });
              }}
            >
              <MessageSquarePlus />
              {lang === "zh" ? "用选段发起协作…" : "Collaborate on selection…"}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
