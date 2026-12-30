import type { MetadataIssue } from "./workspace-care";
import { isMaterial } from "./collaboration";
import { workspaceFileKind } from "./workspace-files";

export const knowledgeSource = (file: string) =>
  !/^wiki\//i.test(file) && (workspaceFileKind(file) === "markdown" || isMaterial(file));

export interface Passage {
  loc: string;
  text: string;
}
export interface SourceInfo {
  file: string;
  version: string;
  state: "new" | "current" | "changed" | "missing" | "unreadable" | "large";
  summary?: string;
  sameAs?: string;
  passages: number;
}
export interface Citation extends Passage {
  file: string;
}
export interface Topic {
  file: string;
  aliases: string[];
  sources: { file: string; version: string; summary: string }[];
  citations: Citation[];
  version: string;
  updated: number;
}
export interface TopicInfo extends Topic {
  state: "current" | "stale" | "missing" | "edited";
  content: string | null;
}
export interface KnowledgeDraft extends Topic {
  id: string;
  purpose: string;
  question: boolean;
  relink?: string;
  group?: string;
  before: string | null;
  after: string;
  thread?: string;
}
export interface KnowledgeJob {
  purpose: string;
  question: boolean;
  files: { file: string; version: string }[];
  update?: { file: string; content: string | null };
  includePrevious?: boolean;
  split?: boolean;
  references?: { file: string; content: string }[];
}
export interface KnowledgeState {
  sources: SourceInfo[];
  topics: TopicInfo[];
  drafts: (KnowledgeDraft & { conflict: boolean })[];
  running?: { purpose: string; step: "preparing" | "reading" | "writing"; files: string[]; thread?: string };
  error?: string;
}
export interface LibraryInfo {
  problem?: MetadataIssue;
  builtIn?: boolean;
  id: string;
  name: string;
  files: string[];
  topics: { file: string; sources: string[] }[];
  drafts: number;
  running?: boolean;
  failed?: boolean;
}
export interface KnowledgeView extends KnowledgeState {
  registryIssue?: MetadataIssue;
  library: string;
  libraries: LibraryInfo[];
}
export type KnowledgeAction =
  | { type: "create" | "rename"; name: string }
  | { type: "delete" }
  | { type: "list" }
  | { type: "add" | "remove"; files: string[] }
  | { type: "start"; job: KnowledgeJob }
  | { type: "stop" | "dismiss" }
  | { type: "apply"; id: string; replacement?: string }
  | { type: "reject"; id: string }
  | { type: "relink"; old: string; file: string }
  | { type: "forget"; file: string }
  | { type: "open"; thread: string };
export type KnowledgeRequest = KnowledgeAction & { library: string };
export interface KnowledgeHit extends Citation {
  libraries?: string[];
  kind: "topic" | "source";
}
export type KnowledgeSearch = KnowledgeQuery & { library: string };
export type KnowledgeQuery = { query: string; file?: string; offset?: number; loc?: string };
export interface KnowledgeMatches {
  hits: KnowledgeHit[];
  total: number;
  start: number;
}
