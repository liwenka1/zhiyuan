import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { conflictBlocks, resolveBlocks } from "@shared/git-conflicts";
import type { GitConflict, GitPullPlan, GitPullPreview, GitPullRequest, GitPullResult } from "@shared/git";
import { transferFailure } from "./push";
import { inspectTarget } from "./restore";

type Run = (args: string[], limit?: number) => Promise<Buffer>;
export interface PullContext {
  root: string;
  git: Run;
  text: (args: string[]) => Promise<string>;
  current: () => Promise<{ head: string; branch: string }>;
  validPath: (file: string) => boolean;
  resolve: (file: string, expected: string, next: string) => Promise<void>;
}

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const mergeOptions = ["-c", "merge.conflictStyle=merge", "-c", "rerere.enabled=false"];
const maxConflicts = 2 * 1024 * 1024;

async function exists(file: string) {
  try {
    await lstat(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

async function checkWorkspace(ctx: PullContext, head: string, branch: string) {
  const { text, git } = ctx;
  const [current, dir, changes] = await Promise.all([
    ctx.current(),
    text(["rev-parse", "--absolute-git-dir"]),
    git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none", "--"])
  ]);
  if (!branch || !oid.test(head) || head !== current.head || branch !== current.branch) return "changed";
  const pending = [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
    "BISECT_START"
  ];
  if ((await Promise.all(pending.map((name) => exists(path.join(dir, name))))).some(Boolean)) return "inProgress";
  // Untracked application history is private and never a reason to block unrelated pulls.
  if (
    decode
      .decode(changes)
      .split("\0")
      .some((row) => row && !row.startsWith("?? .zhiyuan/"))
  )
    return "dirty";
  return null;
}

// A fork may receive pushes while the upstream is a different repository. Never
// derive a fetch refspec from the push badge or from renderer-supplied paths.
async function upstream(ctx: PullContext, head: string, branch: string) {
  const { text } = ctx;
  const [local, ref, tracking, remote, source] = (
    await text([
      "for-each-ref",
      "--count=1",
      "--format=%(objectname)%00%(refname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)",
      "refs/heads/" + branch
    ])
  ).split("\0");
  if (local !== head || ref !== "refs/heads/" + branch) throw Error("Branch changed");
  if (!tracking || !remote || remote === ".") return;
  if (
    !source?.startsWith("refs/heads/") ||
    remote.startsWith("-") ||
    tracking !== "refs/remotes/" + remote + "/" + source.slice("refs/heads/".length)
  )
    throw Error("Unsafe upstream");
  const url = await text(["remote", "get-url", "--", remote]);
  if (!url || /[\n\r]/.test(url)) throw Error("Invalid upstream");
  await ctx.git(["check-ref-format", tracking]);
  // Never let a symbolic remote-tracking ref redirect a fetch into a local branch.
  const sym = await text(["symbolic-ref", "-q", tracking]).catch((e) => {
    if (e.code === 1) return "";
    throw e;
  });
  if (sym) throw Error("Indirect upstream");
  return { tracking, remote, source, url };
}

async function mergePreview(ctx: PullContext, tip: string) {
  let conflicted = false;
  const raw = await ctx
    .git([...mergeOptions, "merge-tree", "--write-tree", "--name-only", "-z", "HEAD", tip])
    .catch((e) => {
      if (e.code !== 1 || !Buffer.isBuffer(e.stdout)) throw e;
      conflicted = true;
      return e.stdout as Buffer;
    });
  const [tree, ...records] = decode.decode(raw).split("\0");
  if (!oid.test(tree)) throw Error("Invalid merge");
  const conflicts: GitConflict[] = [];
  if (conflicted) {
    const end = records.indexOf("");
    // Directory-level conflicts need not have a conflicted path. Do not infer a
    // clean merge from an empty list or try to resolve structural conflicts as text.
    if (end <= 0) return;
    const files = records.slice(0, end);
    const simple = new Set<string>();
    for (let i = end + 1; records[i]; ) {
      const count = Number(records[i++]);
      if (!Number.isSafeInteger(count) || count < 1 || count > records.length - i) return;
      const file = records[i];
      i += count;
      const type = records[i++];
      i++; // human-readable, potentially localized message
      if (type === "Auto-merging") continue;
      if (count !== 1 || !["CONFLICT (contents)", "CONFLICT (add/add)"].includes(type)) return;
      simple.add(file);
    }
    let remaining = maxConflicts;
    for (const file of files) {
      if (!ctx.validPath(file) || !simple.has(file)) return;
      try {
        // Use the same path and link checks as the eventual guarded write.
        inspectTarget(ctx.root, file);
      } catch {
        return;
      }
      const mode = await ctx.text(["ls-tree", "-z", tree, "--", file]);
      if (!/^100(644|755) blob /.test(mode)) return;
      const blob = await ctx.git(["cat-file", "blob", tree + ":" + file], remaining).catch(() => null);
      if (!blob || blob.includes(0) || blob.length > remaining) return;
      remaining -= blob.length;
      const text = decode.decode(blob);
      if (!conflictBlocks(text).length) return;
      conflicts.push({ file, text });
    }
  }
  return { tree, conflicts };
}

export async function planPull(
  ctx: PullContext,
  head: string,
  branch: string,
  fetch: boolean
): Promise<GitPullPreview> {
  const { text, git } = ctx;
  const blocked = await checkWorkspace(ctx, head, branch);
  if (blocked) return { status: blocked };
  const source = await upstream(ctx, head, branch);
  if (!source) return { status: "noUpstream" };
  if (fetch) {
    try {
      await git([
        "fetch",
        "--no-tags",
        "--no-prune",
        "--no-prune-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--refmap=",
        "--",
        source.remote,
        source.source + ":" + source.tracking
      ]);
    } catch (e) {
      return { status: transferFailure(e) };
    }
    if (JSON.stringify(await upstream(ctx, head, branch)) !== JSON.stringify(source)) return { status: "changed" };
  }
  const tip = await text(["rev-parse", "--verify", source.tracking + "^{commit}"]);
  if (!oid.test(tip)) return { status: "changed" };
  const [ahead, behind] = (await text(["rev-list", "--left-right", "--count", head + "..." + tip, "--"]))
    .split(/\s+/)
    .map(Number);
  if (!behind) return { status: "current" };
  if (await text(["rev-list", "-1", "--full-history", head + ".." + tip, "--", ".zhiyuan"]))
    return { status: "protected" };
  // Branch-specific strategy options could resolve a different tree from the
  // one shown in the preview (for example, preferring one side silently).
  const options = await text(["config", "--get-all", "branch." + branch + ".mergeOptions"]).catch((e) => {
    if (e.code !== 1) throw e;
    return "";
  });
  if (options.trim()) return { status: "unavailable" };
  const preview = ahead ? await mergePreview(ctx, tip) : { tree: tip, conflicts: [] };
  if (!preview) return { status: "unsupported" };
  const changes = decode
    .decode(
      await git([
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--name-status",
        "-z",
        head,
        preview.tree,
        "--"
      ])
    )
    .split("\0");
  const files: GitPullPlan["files"] = [];
  for (let i = 0; changes[i]; i += 2) {
    const file = changes[i + 1];
    if (!ctx.validPath(file)) return { status: "protected" };
    // Git ignores some existing files in status. Never replace one on checkout.
    const code = changes[i];
    if (code !== "A" && code !== "D" && code !== "M" && code !== "T") return { status: "unsupported" };
    if (code === "A" && (await exists(path.join(ctx.root, file)))) return { status: "dirty" };
    files.push({ file, area: "commit", code });
  }
  const key = createHash("sha256")
    .update(JSON.stringify([ctx.root, head, branch, source, tip, preview.tree]))
    .digest("hex");
  return {
    status: "ready",
    head,
    branch,
    upstream: source.tracking.slice("refs/remotes/".length),
    tip,
    tree: preview.tree,
    key,
    ahead,
    behind,
    files,
    conflicts: preview.conflicts
  };
}

function resolutions(plan: GitPullPlan, request: GitPullRequest) {
  if (!Array.isArray(request.resolutions) || request.resolutions.length !== plan.conflicts.length)
    throw Error("Missing choices");
  return plan.conflicts.map(({ file, text }, i) => {
    const answer = request.resolutions[i];
    if (!text || answer.file !== file || !Array.isArray(answer.choices)) throw Error("Conflict changed");
    const next = resolveBlocks(text, answer.choices);
    if (Buffer.byteLength(next) > maxConflicts) throw Error("Result too large");
    return { file, text, next };
  });
}

export async function applyPull(ctx: PullContext, request: GitPullRequest): Promise<GitPullResult> {
  const { head, branch } = request;
  const plan = await planPull(ctx, head, branch, false);
  if (plan.status !== "ready") return plan.status;
  if (plan.key !== request.key) return "changed";
  const answers = resolutions(plan, request);
  const blocked = await checkWorkspace(ctx, head, branch);
  if (blocked) return blocked;
  const flags = ["--no-edit", "--no-autostash", "--no-overwrite-ignore", "--no-squash", "--no-stat"];
  if (!plan.ahead) {
    await ctx.git([...mergeOptions, "merge", "--ff-only", ...flags, plan.tip]);
    return "pulled";
  }
  // The user has explicitly accepted this merge. Leave the final commit to the
  // normal commit UI (including hooks, signing and editing the commit message).
  try {
    await ctx.git([...mergeOptions, "merge", "--no-ff", "--no-commit", "-s", "ort", ...flags, plan.tip]).catch((e) => {
      if (e.code !== 1 || !answers.length) throw e;
    });
    if ((await ctx.text(["rev-parse", "--verify", "MERGE_HEAD"])) !== plan.tip) return "interrupted";
    for (const { file, text, next } of answers) {
      await ctx.resolve(file, text, next);
    }
    if ((await ctx.git(["ls-files", "--unmerged", "-z"])).length) return "interrupted";
    return "merged";
  } catch {
    return "interrupted";
  }
}
