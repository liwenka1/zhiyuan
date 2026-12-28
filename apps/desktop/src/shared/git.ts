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
export type GitSync =
  | { state: "untracked" | "detached" | "unknown" }
  | { state: "tracked"; remote: string; outgoing: string[]; behind: number };

export interface GitPushTarget {
  remote: string;
  branch: string;
  key: string;
}
export type GitPushPlan =
  | { status: "ready"; publish: boolean; targets: GitPushTarget[] }
  | { status: "noRemote" | "unavailable" | "changed" };
export interface GitPushRequest {
  head: string;
  branch: string;
  key: string;
}
export type GitPushResult =
  | "pushed"
  | "trackingFailed"
  | "changed"
  | "protected"
  | "rejected"
  | "auth"
  | "network"
  | "failed";

export interface LocalRepository extends GitLog {
  kind: "repository";
  branch: string;
  head: string;
  sync: GitSync;
  files: GitFile[];
  stagedKey: string;
  blocked: boolean;
}
export type GitState = LocalRepository | { kind: "uninitialized" | "nested" | "missing" };
export type GitComparison = { worktreeKey?: string } & (
  | { kind: "text"; before: string | null; after: string | null }
  | { kind: "binary" | "large" | "conflict" | "unsupported" }
);
export type GitRestoreSelection =
  | { side: "before"; chunk?: { fromA: number; fromB: number } }
  | { side: "after"; chunk?: never };
export type GitRestoreRequest = {
  head: string;
  stagedKey: string;
  hash: string;
  file: string;
} & GitRestoreSelection;

export type GitRestorePreview =
  | { status: "ready"; key: string; create: boolean }
  | { status: "same" | "unstaged" | "overlap" | "unavailable" };

export type GitAction =
  | ({ type: "restore"; key: string } & GitRestoreRequest)
  | { type: "init" }
  | { type: "stage" | "unstage"; file: string; worktreeKey?: string; head: string; stagedKey: string }
  | { type: "commit"; message: string; head: string; stagedKey: string };
