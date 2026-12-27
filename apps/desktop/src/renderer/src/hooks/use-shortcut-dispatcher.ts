import { useEffect, useMemo } from "react";
import { useNoteStore, useShortcutsStore } from "@/stores";
import { isAttachment } from "@shared/workspace-files";
import { normalizeShortcutBinding, type ShortcutId, type ShortcutBinding, type ShortcutConfig } from "@shared";
import { createShortcutActions, type ShortcutActionContext } from "@/actions/shortcut-actions";

interface ShortcutDispatcherOptions {
  context: ShortcutActionContext;
  enabled?: boolean;
  allowedShortcuts?: ReadonlySet<ShortcutId>;
}

const MARKDOWN_SHORTCUTS = new Set<ShortcutId>([
  "togglePreviewMode",
  "toggleSplitMode",
  "toggleExportPreview",
  "togglePresentationMode",
  "formatNote"
]);

const MODIFIER_KEYS = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight"
]);

const editorShortcutHandlers = new WeakMap<Window, (event: KeyboardEvent) => boolean>();

export function dispatchEditorShortcut(event: KeyboardEvent): boolean {
  return editorShortcutHandlers.get(window)?.(event) ?? false;
}

export function isMenuOrDialogTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('[role="menu"], [role="dialog"], [role="alertdialog"]');
}

function matchesBinding(event: KeyboardEvent, binding: ShortcutBinding) {
  return (
    event.code === binding.code &&
    event.ctrlKey === binding.ctrl &&
    event.shiftKey === binding.shift &&
    event.altKey === binding.alt &&
    event.metaKey === binding.meta
  );
}

function shouldIgnoreEvent(target: EventTarget | null, event: KeyboardEvent) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest?.(".xterm")) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (isMenuOrDialogTarget(target)) return true;
  if (target.isContentEditable) {
    if (!event.ctrlKey && !event.metaKey && !event.altKey) return true;
  }
  return false;
}

export function useShortcutDispatcher({ context, enabled = true, allowedShortcuts }: ShortcutDispatcherOptions) {
  const shortcuts = useShortcutsStore((state) => state.shortcuts);
  const actions = useMemo(() => createShortcutActions(context).actions, [context]);

  useEffect(() => {
    if (!enabled) return;

    // Capture the terminal toggle before an editor, text field or the shell consumes it.
    const handleTerminalShortcut = (event: KeyboardEvent) => {
      if (allowedShortcuts && !allowedShortcuts.has("toggleTerminal")) return;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        !matchesBinding(event, shortcuts.toggleTerminal) ||
        isMenuOrDialogTarget(event.target)
      )
        return;
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.matches("input, textarea, select")) &&
        !/^F\d+$/.test(event.code)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) actions.toggleTerminal();
    };

    const handleKeyDown = (event: KeyboardEvent): boolean => {
      if (event.defaultPrevented || event.isComposing || shouldIgnoreEvent(event.target, event)) {
        return false;
      }
      if (MODIFIER_KEYS.has(event.code)) return false;

      const entries = Object.entries(shortcuts) as [ShortcutId, ShortcutConfig[ShortcutId]][];
      const isMac = navigator.userAgent.toLowerCase().includes("mac");
      for (const [id, binding] of entries) {
        if (id === "toggleTerminal" || (allowedShortcuts && !allowedShortcuts.has(id))) continue;
        const normalized = isMac ? normalizeShortcutBinding(binding, id, "mac") : binding;
        if (matchesBinding(event, normalized)) {
          if (MARKDOWN_SHORTCUTS.has(id) && isAttachment(useNoteStore.getState().selectedNoteId ?? "")) return false;
          event.preventDefault();
          if (!event.repeat) actions[id]?.();
          return true;
        }
      }
      return false;
    };

    editorShortcutHandlers.set(window, handleKeyDown);
    window.addEventListener("keydown", handleTerminalShortcut, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      editorShortcutHandlers.delete(window);
      window.removeEventListener("keydown", handleTerminalShortcut, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [actions, allowedShortcuts, enabled, shortcuts]);
}
