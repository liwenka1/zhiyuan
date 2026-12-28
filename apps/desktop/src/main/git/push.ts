import { createHash } from "node:crypto";
import type { GitPushPlan, GitPushRequest, GitPushResult, GitPushTarget } from "@shared/git";

type Git = (args: string[]) => Promise<string>;

// Use the same destination for the outgoing badges and the actual push. In a fork
// the push ref can differ from the pull upstream, including the remote branch name.
export async function branchRefs(git: Git, head: string, branch: string) {
  const [local, name, upstream, push, upstreamRemote, pushRemote, upstreamRef, pushRef] = (
    await git([
      "for-each-ref",
      "--count=1",
      "--format=%(objectname)%00%(refname)%00%(upstream)%00%(push)%00%(upstream:remotename)%00%(push:remotename)%00%(upstream:remoteref)%00%(push:remoteref)",
      "refs/heads/" + branch
    ])
  ).split("\0");
  if (local !== head || name !== "refs/heads/" + branch) throw new Error("Branch changed");
  if (!push && pushRemote && pushRemote !== upstreamRemote && upstream) throw new Error("Ambiguous push branch");
  return {
    tracking: push || upstream,
    remote: push ? pushRemote : upstreamRemote,
    ref: pushRef || (!push || push === upstream ? upstreamRef : ""),
    publish: !upstream
  };
}

export async function preparePush(git: Git, root: string, head: string, branch: string): Promise<GitPushPlan> {
  const refs = await branchRefs(git, head, branch);
  const names = (await git(["remote"])).split("\n").filter(Boolean);
  if (!names.length) return { status: "noRemote" };
  const targets: GitPushTarget[] = [];
  for (const remote of names) {
    if (remote.startsWith("-") || (refs.remote && remote !== refs.remote)) continue;
    const prefix = "refs/remotes/" + remote + "/";
    if (refs.tracking && !refs.tracking.startsWith(prefix)) continue;
    const ref = refs.ref || "refs/heads/" + branch;
    if (!ref.startsWith("refs/heads/")) continue;
    const destination = ref.slice("refs/heads/".length);
    if (refs.tracking && refs.tracking !== prefix + destination) continue;
    // A remote can have multiple push URLs. Only offer a single unambiguous destination.
    // Keep URLs (which may include credentials) out of IPC, including error messages.
    const url = await git(["remote", "get-url", "--push", "--all", "--", remote]);
    if (!url || /[\r\n]/.test(url)) continue;
    const key = createHash("sha256")
      .update(JSON.stringify([root, head, branch, remote, destination, refs, url]))
      .digest("hex");
    targets.push({ remote, branch: destination, key });
  }
  if (!targets.length || (refs.tracking && targets.length > 1)) return { status: "unavailable" };
  return { status: "ready", publish: refs.publish, targets };
}

export function transferFailure(error: unknown): "auth" | "network" | "failed" {
  const message = String((error as { stderr?: Buffer }).stderr ?? "");
  if (/authentication|permission denied|could not read (username|password)|access denied|403|401/i.test(message))
    return "auth";
  if (/could not resolve|unable to access|connection (refused|timed out)|network is unreachable/i.test(message))
    return "network";
  return "failed";
}

function pushFailure(error: unknown): GitPushResult {
  const { stdout, stderr } = error as { stdout?: Buffer; stderr?: Buffer };
  const output = String(stdout ?? "");
  if (/non-fast-forward|fetch first/i.test(output + String(stderr ?? ""))) return "outdated";
  if (/^!\t/m.test(output)) return "rejected";
  return transferFailure(error);
}

export async function pushCommit(
  git: Git,
  request: GitPushRequest,
  target: GitPushTarget,
  publish: boolean
): Promise<GitPushResult> {
  const { head, branch } = request;
  const { remote, branch: destination } = target;
  const tracking = "refs/remotes/" + remote + "/" + destination;
  const tip = await git(["rev-parse", "--verify", "--quiet", tracking + "^{commit}"]).catch((error) => {
    if (error.code === 1) return "";
    throw error;
  });
  // The project archive can contain private conversations. Check outgoing history,
  // including files added outside the app and removed before the last commit.
  const range = tip ? tip + ".." + head : head;
  if (await git(["rev-list", "-1", "--full-history", range, "--", ".zhiyuan"])) return "protected";
  try {
    // An explicit immutable source prevents a later checkout/commit from being sent.
    // Do not follow tags, push submodules or inherit broad/forced push refspecs.
    await git([
      "push",
      "--porcelain",
      "--no-follow-tags",
      "--recurse-submodules=no",
      "--",
      remote,
      head + ":refs/heads/" + destination
    ]);
  } catch (error) {
    return pushFailure(error);
  }
  if (publish) {
    // Git can't infer an upstream from an object ID. Only set it after a successful push.
    try {
      const refs = await branchRefs(git, head, branch);
      if (!refs.publish || (await git(["symbolic-ref", "-q", "HEAD"])) !== "refs/heads/" + branch)
        return "trackingFailed";
      await git(["branch", "--set-upstream-to=" + tracking, "--", branch]);
    } catch {
      return "trackingFailed";
    }
  }
  return "pushed";
}
