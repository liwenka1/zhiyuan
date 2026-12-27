export type GitArea = "working" | "staged" | "commit";
export interface GitFile {
  file: string;
  previous?: string;
  area: GitArea;
  code: "A" | "M" | "D" | "R" | "C" | "U" | "T";
}
export interface GitCommit {
  hash: string;
  author: string;
  subject: string;
  time: number;
}
export interface GitCommitDetails {
  hash: string;
  message: string;
  files: GitFile[];
}
export interface GitLog {
  commits: GitCommit[];
  more: boolean;
}
export interface LocalRepository extends GitLog {
  kind: "repository";
  branch: string;
  head: string;
  files: GitFile[];
  stagedKey: string;
  blocked: boolean;
}
export type GitState = LocalRepository | { kind: "uninitialized" | "nested" | "missing" };
export type GitComparison = { worktreeKey?: string } & (
  | { kind: "text"; before: string | null; after: string | null }
  | { kind: "binary" | "large" | "conflict" | "unsupported" }
);
export type GitAction =
  | { type: "init" }
  | { type: "stage" | "unstage"; file: string; worktreeKey?: string; head: string; stagedKey: string }
  | { type: "commit"; message: string; head: string; stagedKey: string };
