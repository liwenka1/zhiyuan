export type PrivateGitState = "outside" | "ignored" | "tracked" | "exposed" | "manual" | "overridden" | "error";
export type PrivateGitInfo = { state: PrivateGitState; exists: boolean; ignored: boolean };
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
  | "outdated"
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
  merging: boolean;
}
export type GitState = LocalRepository | { kind: "uninitialized" | "nested" | "missing" };
export type GitFileStatus = Pick<LocalRepository, "files" | "stagedKey" | "merging" | "branch" | "head">;
export type GitComparison = { worktreeKey?: string } & (
  | { kind: "text"; before: string | null; after: string | null }
  | { kind: "conflict"; text?: string }
  | { kind: "binary" | "large" | "unsupported" }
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
  | { type: "resolve"; head: string; stagedKey: string; file: string; worktreeKey: string; choices: string[] }
  | ({ type: "restore"; key: string } & GitRestoreRequest)
  | { type: "init" }
  | { type: "stage" | "unstage"; file: string; worktreeKey?: string; head: string; stagedKey: string }
  | { type: "commit"; message: string; head: string; stagedKey: string; merging?: boolean };

export interface GitConflict {
  file: string;
  text: string;
}

export interface GitPullPlan {
  status: "ready";
  head: string;
  branch: string;
  upstream: string;
  tip: string;
  tree: string;
  key: string;
  ahead: number;
  behind: number;
  files: GitFile[];
  conflicts: GitConflict[];
}
export type GitPullIssue =
  | "current"
  | "dirty"
  | "inProgress"
  | "noUpstream"
  | "unavailable"
  | "changed"
  | "protected"
  | "network"
  | "auth"
  | "failed"
  | "unsupported"
  | "interrupted";
export type GitPullPreview = GitPullPlan | { status: GitPullIssue };
export interface GitPullRequest {
  head: string;
  branch: string;
  key: string;
  resolutions: { file: string; choices: string[] }[];
}
export type GitPullResult = GitPullIssue | "pulled" | "merged";
