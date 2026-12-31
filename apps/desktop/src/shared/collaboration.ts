export type ConnectionAction = "status" | "connect" | "repair" | "disconnect" | "test";
export type ConnectionState = "missing" | "available" | "connected" | "repair" | "conflict" | "invalid" | "unavailable";
export interface CodexConnection {
  state: ConnectionState;
  version?: string;
  tested?: boolean;
}

export type NoteScope = "selection" | "note" | "folder" | "workspace" | "project" | "materials";

export const maxSessions = 8;
export interface AccessDetails {
  memory?: import("./role-memory").MemoryReceipt;
  knowledge?: string[];
  files: string[];
  references: string[];
  changes: { file: string; created: number }[];
  discussions: string[];
  saveConversation: boolean;
  includeNewFiles: boolean;
}

export interface AccessRequest {
  role?: string;
  identified?: boolean;
  id: string;
  goal: string;
  expires: number;
}

export interface CollaborationInbox {
  sessions: ReviewSession[];
  requests: AccessRequest[];
}

export interface ShareNotes {
  memory?: import("./role-memory").MemoryShare;
  knowledge?: string[];
  requestId?: string;
  readOnly?: boolean;
  scope: NoteScope;
  folder: string;
  ids: string[];
  references?: string[];
  documents?: string[];
  historyIds?: number[];
  historyText?: boolean;
  discussionIds?: string[];
  liveContext?: boolean;
  goal?: string;
  saveConversation?: boolean;
  includeNewFiles?: boolean;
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
  origin?: string;
}

export interface ReviewSession {
  memory?: import("./role-memory").MemoryReceipt;
  goal?: string;
  requestCode?: string;
  claimed?: boolean;
  readOnly?: boolean;
  groupId: string;
  task: string;
  scope: NoteScope;
  folder: string;
  count: number;
  referenceCount: number;
  documentCount?: number;
  historyCount?: number;
  discussionCount?: number;
  historyText?: boolean;
  liveContext?: boolean;
  target: string;
  expires: number;
  tracking?: "watching" | "complete" | "unavailable" | "uncertain" | "unchanged" | "incomplete";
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
  origin?: "codex" | "unverified";
  commits?: string[];
  omitted?: number;
  removed: boolean;
  added: boolean;
}

export interface Revision extends RevisionInfo {
  sources: string[];
  head: number;
  before: string | null;
  after: string | null;
}

export interface ConversationLine {
  role: "user" | "assistant";
  text: string;
  target: boolean;
}
export interface Conversation {
  memory?: import("./role-memory").MemoryTrace;
  status: "available" | "archived" | "deleted" | "unknown";
  snapshot: "saved" | "partial" | "disabled" | "missing";
  messages: ConversationLine[];
  starred: boolean;
}
export interface ConversationSummary {
  groupId: string;
  created: number;
  title: string;
  starred: boolean;
}
export type ConversationAction = "check" | "open" | "fork" | "snapshot" | "star" | "forget";
export type RevisionRequest = {
  id: number;
  side: "before" | "after";
  head: number;
  chunk?: { fromA: number; fromB: number };
};

export const maxHistory = 48;
export const maxDiscussions = 8;
export const maxDocuments = 32;
export const isMaterial = (file: string) => /\.(pdf|docx?|odt|rtf|xlsx?|ods|csv|tsv)$/i.test(file);

export type WorkspaceSample =
  | { kind: "knowledge"; file: string }
  | { kind: "context"; files: string[]; documents: string[]; offset: number }
  | {
      kind: "document";
      file: string;
      offset: number;
      page: number;
      sheet: number;
      start: number;
      count: number;
      column: number;
      columns: number;
    };
