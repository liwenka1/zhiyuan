import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { WorkspaceGit } from "../../apps/desktop/src/main/git/repository";
import { conflictBlocks, resolveBlocks } from "../../apps/desktop/src/shared/git-conflicts";

vi.mock("electron", () => ({ shell: {} }));

describe("Pull and merge", () => {
  let dir: string, root: string, peer: string, repo: WorkspaceGit, head: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: "pipe"
    }).trim();
  // The app invokes Git separately, and even a --no-commit merge needs a committer.
  function configureIdentity(cwd: string) {
    git(cwd, "config", "--local", "user.name", "Test");
    git(cwd, "config", "--local", "user.email", "t@example.invalid");
  }
  const file = "文章 a.md";
  const read = () => readFileSync(path.join(root, file), "utf8");
  const write = (cwd: string, text: string | Buffer, name = file) => writeFileSync(path.join(cwd, name), text);
  function update(cwd: string, text: string | Buffer, name = file) {
    write(cwd, text, name);
    git(cwd, "add", "--", name);
    git(cwd, "commit", "-qm", "修改");
    if (cwd === peer) git(cwd, "push", "-q", "origin", "HEAD");
  }
  const plan = async () => {
    const result = await repo.previewPull(head, "topic");
    if (result.status !== "ready") throw Error(result.status);
    return result;
  };
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "zy-pull-"));
    for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
    for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"]) vi.stubEnv(key, dir);
    root = path.join(dir, "project");
    peer = path.join(dir, "peer");
    const origin = path.join(dir, "remote.git");
    git(dir, "init", "-q", "--bare", "-b", "main", origin);
    git(dir, "init", "-qb", "topic", root);
    configureIdentity(root);
    update(root, "one\ntwo\nthree\n");
    git(root, "remote", "add", "origin", origin);
    git(root, "push", "-qu", "origin", "HEAD:main");
    git(dir, "clone", "-q", origin, peer);
    configureIdentity(peer);
    head = git(root, "rev-parse", "HEAD");
    repo = new WorkspaceGit(root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  it("pulls the configured upstream even when pushing to a fork, without switching branches or touching untracked private files", async () => {
    git(root, "remote", "add", "fork", path.join(dir, "elsewhere"));
    git(root, "config", "remote.pushDefault", "fork");
    mkdirSync(path.join(root, ".zhiyuan"));
    write(root, "local", ".zhiyuan/secret");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "current" });
    update(peer, "remote\n");
    const p = await plan();
    expect(p).toMatchObject({ upstream: "origin/main", behind: 1, ahead: 0, files: [{ file, code: "M" }] });
    expect(read()).toContain("two");
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("pulled");
    expect(read()).toBe("remote\n");
    expect(git(root, "branch", "--show-current")).toBe("topic");
    expect(git(root, "rev-parse", "HEAD")).toBe(git(peer, "rev-parse", "HEAD"));
    expect(readFileSync(path.join(root, ".zhiyuan/secret"), "utf8")).toBe("local");
  });
  it("blocks dirty, staged, untracked, ignored collisions and changed destinations before updating any file", async () => {
    update(peer, "remote");
    const p = await plan();
    write(root, "mine");
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("dirty");
    git(root, "add", file);
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "dirty" });
    expect(git(root, "show", ":" + file)).toBe("mine");
    git(root, "restore", "--staged", "--worktree", file);
    write(root, "local", "new.md");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "dirty" });
    write(root, "new.md\n", ".git/info/exclude");
    update(peer, "other", "new.md");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "dirty" });
    expect(readFileSync(path.join(root, "new.md"), "utf8")).toBe("local");
    git(root, "remote", "set-url", "origin", peer);
    expect(await repo.pull({ ...p, resolutions: [] })).not.toBe("pulled");
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
  });
  it("previews a clean divergence without touching files, then prepares a normal merge commit", async () => {
    update(peer, "remote");
    update(root, "mine", "local.md");
    head = git(root, "rev-parse", "HEAD");
    const p = await plan();
    expect(p).toMatchObject({ ahead: 1, behind: 1, conflicts: [] });
    expect(await repo.comparePull(head, "topic", p.key, file)).toMatchObject({
      before: "one\ntwo\nthree\n",
      after: "remote"
    });
    await expect(repo.comparePull(head, "topic", p.key, "local.md")).rejects.toThrow();
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("merged");
    expect(read()).toBe("remote");
    expect(git(root, "rev-parse", "MERGE_HEAD")).toBe(p.tip);
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "inProgress" });
  });
  it("keeps virtual conflicts off disk until all decisions are confirmed and rechecks on resume", async () => {
    update(root, "one\nlocal\nthree\n");
    update(peer, "one\nremote\nthree\n");
    head = git(root, "rev-parse", "HEAD");
    const p = await plan();
    expect(p.conflicts).toHaveLength(1);
    expect(conflictBlocks(p.conflicts[0].text!)).toMatchObject([{ local: "local\n", remote: "remote\n" }]);
    expect(await repo.previewPull(head, "topic", p.key)).toEqual(p);
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("failed");
    expect(read()).toBe("one\nlocal\nthree\n");
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(await repo.pull({ ...p, resolutions: [{ file, choices: ["chosen\n"] }] })).toBe("merged");
    expect(read()).toBe("one\nchosen\nthree\n");
    expect(git(root, "show", ":" + file)).toBe(read().trim());
    expect(git(root, "ls-files", "-u")).toBe("");
  });
  it("revalidates a preview against changes to the remote ref, URL and current branch", async () => {
    update(peer, "remote");
    const p = await plan();
    git(root, "remote", "set-url", "origin", peer);
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("changed");
    git(root, "remote", "set-url", "origin", path.join(dir, "remote.git"));
    update(peer, "again");
    git(root, "fetch", "-q");
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("changed");
    git(root, "switch", "-qc", "other");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "changed" });
    expect(await repo.previewPull(head, "other")).toEqual({ status: "noUpstream" });
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
  });
  it("keeps unsupported binary conflicts out of the working tree", async () => {
    update(peer, Buffer.from([0, 1]));
    update(root, Buffer.from([0, 2]));
    head = git(root, "rev-parse", "HEAD");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "unsupported" });
    expect(git(root, "status", "--porcelain")).toBe("");
  });
  it("can resume locally without the remote and refuses missing or redirected upstream refs", async () => {
    update(peer, "changed\n");
    update(root, "local\n");
    head = git(root, "rev-parse", "HEAD");
    const p = await plan();
    const origin = path.join(dir, "remote.git");
    rmSync(origin, { recursive: true, force: true });
    expect(await repo.previewPull(head, "topic", p.key)).toEqual(p);
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "failed" });
    git(root, "symbolic-ref", "refs/remotes/origin/main", "refs/heads/topic");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "unavailable" });
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
    expect(read()).toBe("local\n");
  });
  it("tracks a branch switch at the same commit and does not apply the other branch's draft", async () => {
    update(peer, "remote\n");
    const p = await plan();
    const status = await repo.fileStatus();
    expect(status).toMatchObject({ head, branch: "topic", files: [], merging: false });
    git(root, "switch", "-qc", "alternate");
    expect(await repo.fileStatus()).toMatchObject({ head, branch: "alternate" });
    expect(await repo.pull({ ...p, resolutions: [] })).toBe("changed");
    expect(read()).toBe("one\ntwo\nthree\n");
  });
  it("rejects incoming private paths", async () => {
    mkdirSync(path.join(peer, ".zhiyuan"));
    update(peer, "not local", ".zhiyuan/record");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "protected" });
    git(peer, "rm", "-q", ".zhiyuan/record");
    update(peer, "public");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "protected" });
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
  });
  it("keeps files unchanged on modify/delete, unsafe conflict paths and ambiguous strategies", async () => {
    update(root, "local");
    head = git(root, "rev-parse", "HEAD");
    git(peer, "rm", "-q", file);
    update(peer, "different", "new.md");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "unsupported" });
    update(root, "local", ".hidden");
    update(peer, "remote", ".hidden");
    update(peer, "one\ntwo\nthree\n");
    head = git(root, "rev-parse", "HEAD");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "unsupported" });
    git(root, "config", "branch.topic.mergeOptions", "-Xours");
    expect(await repo.previewPull(head, "topic")).toEqual({ status: "unavailable" });
    expect(read()).toBe("local");
    expect(git(root, "status", "--porcelain")).toBe("");
  });
  it("requires every file in a multi-file conflict and can finish even when all local lines are retained", async () => {
    const code = "app.ts";
    update(root, "let x = 1;\n", code);
    update(root, "local\n");
    update(peer, "let x = 2;\n", code);
    update(peer, "remote\n");
    head = git(root, "rev-parse", "HEAD");
    const p = await plan();
    expect(p.conflicts).toHaveLength(2);
    const resolutions = p.conflicts.map(({ file, text }) => ({
      file,
      choices: conflictBlocks(text!).map((c) => c.local)
    }));
    expect(await repo.pull({ ...p, resolutions: resolutions.slice(1) })).toBe("failed");
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(await repo.pull({ ...p, resolutions })).toBe("merged");
    const state = await repo.state();
    if (state.kind !== "repository") throw Error("missing repo");
    expect(state.files).toEqual([]);
    expect(state.merging).toBe(true);
    expect((await repo.pushPlan(head, "topic")).status).toBe("unavailable");
    const action = { type: "commit" as const, head, message: "保留本地修改", stagedKey: state.stagedKey };
    await expect(repo.change(action)).rejects.toThrow();
    await repo.change({ ...action, merging: true });
    expect(git(root, "log", "-1", "--format=%P")).toBe(head + " " + p.tip);
    expect(read()).toBe("local\n");
  });
  it("handles an existing merge and refuses to overwrite an external edit", async () => {
    update(root, "local\n");
    update(peer, "remote\n");
    head = git(root, "rev-parse", "HEAD");
    git(root, "fetch", "-q");
    expect(() => git(root, "merge", "--no-edit", "origin/main")).toThrow();
    const state = await repo.state();
    if (state.kind !== "repository") throw Error("missing repo");
    const view = await repo.compare(null, "working", file);
    expect(view.kind).toBe("conflict");
    const request = {
      type: "resolve" as const,
      file,
      choices: ["merged\n"],
      head,
      worktreeKey: view.worktreeKey!,
      stagedKey: state.stagedKey
    };
    write(root, "manual\n" + read());
    await expect(repo.change(request)).rejects.toThrow();
    expect(read()).toContain("manual");
    await repo.change({ ...request, worktreeKey: (await repo.compare(null, "working", file)).worktreeKey! });
    expect(read()).toBe("manual\nmerged\n");
    expect(git(root, "ls-files", "-u")).toBe("");
  });
});
it("resolves multiple diff3 hunks while preserving clean lines, CRLF and empty choices", () => {
  const text =
    "title\r\n<<<<<<< HEAD\r\na\r\n||||||| base\r\nb\r\n=======\r\nc\r\n>>>>>>> main\r\nmiddle\r\n<<<<<<< HEAD\r\n=======\r\nx\r\n>>>>>>> other\r\ntail";
  const parts = conflictBlocks(text);
  expect(parts.length).toBe(2);
  expect(resolveBlocks(text, [parts[0].remote, parts[1].local])).toBe("title\r\nc\r\nmiddle\r\ntail");
  expect(resolveBlocks(text, ["combined", ""])).toBe("title\r\ncombined\r\nmiddle\r\ntail");
  expect(() => resolveBlocks(text, ["<<<<<<< local", ""])).toThrow();
  expect(() => resolveBlocks(text, [null, ""])).toThrow();
});
