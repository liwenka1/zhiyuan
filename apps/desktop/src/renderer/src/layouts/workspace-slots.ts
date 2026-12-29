import { createContext, type ReactNode } from "react";

export type WorkspaceMode = "files" | "knowledge" | "history" | "git";

export interface WorkspaceViews {
  mode: WorkspaceMode;
  navigation: ReactNode;
  views: ReactNode;
}

// Each view owns its data and actions. The three resizable panels stay mounted across views.
export const WorkspaceSlots = createContext<{
  left: HTMLDivElement | null;
  middle: HTMLDivElement | null;
  detail: HTMLDivElement | null;
} | null>(null);
