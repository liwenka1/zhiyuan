export type ConnectionAction = "status" | "connect" | "repair" | "disconnect" | "test";
export type ConnectionState =
  | "missing"
  | "available"
  | "connected"
  | "legacy"
  | "repair"
  | "conflict"
  | "invalid"
  | "unavailable";
export interface CodexConnection {
  state: ConnectionState;
  version?: string;
  tested?: boolean;
}

export type NoteScope = "selection" | "note" | "folder" | "workspace";

export interface ShareNotes {
  scope: NoteScope;
  folder: string;
  ids: string[];
  references?: string[];
  selection?: { from: number; text: string };
}

export type Decision = "accept" | "reject" | "undo";

export interface Suggestion {
  id: number;
  file: string;
  reason: string;
  original: string | null;
  replacement: string;
  citations: { file: string; version: number; line: number; excerpt: string }[];
  state: "pending" | "accepted" | "rejected" | "undone" | "stale";
  canUndo: boolean;
}

export interface ReviewSession {
  task: string;
  scope: NoteScope;
  folder: string;
  count: number;
  referenceCount: number;
  target: string;
  expires: number;
  proposals: Suggestion[];
}

export interface ReviewAction {
  task: string;
  id: number;
  decision: Decision;
}
