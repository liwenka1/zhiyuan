export type ConnectionAction = "status" | "connect" | "repair" | "disconnect" | "test";
export type ConnectionState = "missing" | "available" | "connected" | "repair" | "conflict" | "invalid" | "unavailable";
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
  goal?: string;
  selection?: { from: number; text: string };
}

export type Decision = "accept" | "reject" | "undo";

export interface Suggestion {
  id: number;
  kind: "draft" | "edit" | "create" | "reply";
  source?: { file: string; text: string };
  file: string;
  reason: string;
  original: string | null;
  replacement: string;
  citations: { file: string; version: number; line: number; excerpt: string }[];
  state: "pending" | "accepted" | "rejected" | "undone" | "received";
  canUndo: boolean;
}

export interface ReviewSession {
  groupId: string;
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
  replacement?: string;
  batch?: number[];
}

export interface ReviewPreview {
  before: string | null;
  after: string | null;
  pending: number[];
  conflict: boolean;
}

export interface RevisionInfo {
  id: number;
  groupId: string;
  file: string;
  created: number;
  reason: string;
  action: "create" | "edit" | "undo" | "restore" | "reply";
  goal: string;
  sourceCount: number;
  removed: boolean;
  added: boolean;
}

export interface Revision extends RevisionInfo {
  sources: string[];
  head: number;
  before: string | null;
  after: string | null;
}

export type RevisionRequest = {
  id: number;
  side: "before" | "after";
  head: number;
  chunk?: { fromA: number; fromB: number };
};
