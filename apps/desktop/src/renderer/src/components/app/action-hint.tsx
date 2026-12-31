import type { ReactElement } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import type { ShortcutId } from "@shared/shortcuts";
import { useShortcutsStore } from "@/stores/use-shortcuts-store";
import { buildBindingParts } from "./settings/tabs/shortcuts/shortcuts-utils";

function Binding({ id }: { id: ShortcutId }) {
  const binding = useShortcutsStore((state) => state.shortcuts[id]);
  return (
    <kbd className="text-muted-foreground shrink-0 font-sans">
      {buildBindingParts(binding, /mac/i.test(navigator.userAgent), id).join(" + ")}
    </kbd>
  );
}

// Render through the original button so focus, dragging and the five navigation slots remain unchanged.
export function ActionHint({
  children,
  shortcut,
  label
}: {
  children: ReactElement<{ "aria-label"?: string }>;
  shortcut?: ShortcutId;
  label?: string;
}) {
  const text = label ?? children.props["aria-label"];
  if (!text) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} delay={360} />
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="pointer-events-none z-50">
          <Tooltip.Popup
            data-action-hint
            role="tooltip"
            className="bg-popover text-popover-foreground ring-foreground/10 flex max-w-80 items-center gap-3 rounded-md px-2.5 py-1.5 text-xs leading-5 shadow-md ring-1"
          >
            <span className="wrap-anywhere">{text}</span>
            {shortcut && <Binding id={shortcut} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
