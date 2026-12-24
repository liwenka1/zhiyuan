import type { ReactNode } from "react";

export function WorkspaceToolbar({ children }: { children: ReactNode }) {
  return (
    <header data-workspace-toolbar className="flex h-12 min-w-0 shrink-0 items-center justify-end gap-1 px-3">
      {children}
    </header>
  );
}
