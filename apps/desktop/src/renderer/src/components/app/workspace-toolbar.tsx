import type { ReactElement, ReactNode } from "react";
import { Tooltip } from "@base-ui/react/tooltip";

export function WorkspaceToolbar({ children }: { children: ReactNode }) {
  return (
    <header data-workspace-toolbar className="flex h-12 min-w-0 shrink-0 items-center justify-end gap-1 px-3">
      {children}
    </header>
  );
}

export function ToolbarHint({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} aria-label={label} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} className="z-50">
          <Tooltip.Popup
            role="tooltip"
            className="bg-foreground text-background rounded-md px-2 py-1 text-xs shadow-sm"
          >
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
