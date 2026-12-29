import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { WorkspaceGit } from "../../apps/desktop/src/main/git/repository";
import { watchReferences } from "../../apps/desktop/src/main/git/watch-refs";
import { textChanges } from "../../apps/desktop/src/shared/text-changes";
import type { GitRestoreRequest } from "../../apps/desktop/src/shared/git";

vi.mock("electron", () => ({ shell: {} }));

describe("Local repository", () => {
  let root: string, repo: WorkspaceGit;
  function git(...args: string[]) {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  }
  const write = (file: string, body: string | Buffer) => writeFileSync(path.join(root, file), body);
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "paper-git-"));
    for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
    for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"]) vi.stubEnv(key, root);
    repo = new WorkspaceGit(root);
    expect((await repo.state()).kind).toBe("uninitialized");
    await repo.change({ type: "init" });
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgsign", "false");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  const status = async () => {
    const info = await repo.state();
    if (info.kind !== "repository") throw Error(info.kind);
    return info;
  };
  const update = async (type: "stage" | "unstage", file: string) => {
    const { head, stagedKey } = await status();
    const worktreeKey = type === "stage" ? (await repo.compare(null, "working", file)).worktreeKey : undefined;
    await repo.change({ type, head, stagedKey, file, worktreeKey });
  };
  const commit = async (message: string) => {
    const { head, stagedKey } = await status();
    await repo.change({ type: "commit", head, stagedKey, message });
    return (await status()).head;
  };
  function addRemote(name: string) {
    const bare = path.join(root, ".git", name + ".git");
    git("init", "--bare", "-q", bare);
    git("remote", "add", name, bare);
  }
  async function pushRequest(remote: string) {
    const { head, branch } = await status();
    const plan = await repo.pushPlan(head, branch);
    if (plan.status !== "ready") throw new Error(plan.status);
    const target = plan.targets.find((target) => target.remote === remote);
    if (!target) throw new Error("Missing target");
    return { head, branch, key: target.key };
  }
  it("publishes to the chosen remote and pushes only the confirmed branch, preserving the index and drafts", async () => {
    git("commit", "--allow-empty", "-qm", "新建");
    const { head, branch } = await status();
    expect(await repo.pushPlan(head, branch)).toEqual({ status: "noRemote" });
    addRemote("origin");
    addRemote("fork");
    const plan = await repo.pushPlan(head, branch);
    expect(plan).toMatchObject({ status: "ready", publish: true, targets: [{ remote: "fork" }, { remote: "origin" }] });
    expect(JSON.stringify(plan)).not.toContain(root);
    expect(await repo.push(await pushRequest("fork"))).toBe("pushed");
    expect(git("rev-parse", "--abbrev-ref", "@{upstream}")).toBe("fork/" + branch);
    expect(git("ls-remote", "origin")).toBe("");
    git("commit", "--allow-empty", "-qm", "新稿");
    git("branch", "keep-local");
    git("tag", "-am", "local", "v1");
    git("config", "push.followTags", "true");
    write("稿件.md", "已暂存");
    git("add", "--", "稿件.md");
    write("稿件.md", "未暂存");
    const request = await pushRequest("fork");
    expect(await repo.push(request)).toBe("pushed");
    expect(git("ls-remote", "--refs", "fork")).toBe(request.head + "\trefs/heads/" + branch);
    expect(git("show", ":稿件.md")).toBe("已暂存");
    expect(readFileSync(path.join(root, "稿件.md"), "utf8")).toBe("未暂存");
    expect((await status()).sync).toMatchObject({ outgoing: [] });
  });
  it("rejects a stale confirmation if HEAD, branch, remote URL or destination changed", async () => {
    git("commit", "--allow-empty", "-qm", "本地");
    addRemote("origin");
    const request = await pushRequest("origin");
    expect(await repo.push({ ...request, key: "not-a-target" })).toBe("changed");
    git("checkout", "-qb", "same-tip");
    expect(await repo.push(request)).toBe("changed");
    git("checkout", "-q", request.branch);
    const url = git("remote", "get-url", "origin");
    addRemote("other");
    git("remote", "set-url", "origin", git("remote", "get-url", "other"));
    expect(await repo.push(request)).toBe("changed");
    git("remote", "set-url", "origin", url);
    git("commit", "--allow-empty", "-qm", "新提交");
    expect(await repo.push(request)).toBe("changed");
    expect(git("ls-remote", "origin")).toBe("");
    expect(git("ls-remote", "other")).toBe("");
    git("checkout", "-q", "--detach");
    const detached = await status();
    expect(await repo.pushPlan(detached.head, detached.branch)).toEqual({ status: "changed" });
  });
  it("honors a renamed upstream and never force pushes or pulls on rejection", async () => {
    git("commit", "--allow-empty", "-qm", "起点");
    addRemote("origin");
    git("push", "-qu", "origin", "HEAD:refs/heads/review/main");
    const { head, branch } = await status();
    expect(await repo.pushPlan(head, branch)).toMatchObject({
      status: "ready",
      publish: false,
      targets: [{ remote: "origin", branch: "review/main" }]
    });
    git("checkout", "-qb", "other");
    git("commit", "--allow-empty", "-qm", "远端");
    git("push", "-q", "origin", "HEAD:refs/heads/review/main");
    const peer = git("rev-parse", "HEAD");
    git("checkout", "-q", branch);
    git("commit", "--allow-empty", "-qm", "本地");
    git("config", "remote.origin.push", "+refs/heads/" + branch + ":refs/heads/review/main");
    const request = await pushRequest("origin");
    expect(await repo.push(request)).toBe("outdated");
    expect(git("rev-parse", "HEAD")).toBe(request.head);
    expect(git("ls-remote", "--refs", "origin")).toBe(peer + "\trefs/heads/review/main");
    git("merge", "-qm", "合并", "other");
    const merged = await pushRequest("origin");
    expect(await repo.push(merged)).toBe("pushed");
    expect(git("ls-remote", "--refs", "origin")).toBe(merged.head + "\trefs/heads/review/main");
  });
  it("refuses to publish to multiple push URLs behind one remote name", async () => {
    git("commit", "--allow-empty", "-qm", "稿件");
    addRemote("origin");
    const request = await pushRequest("origin");
    git("remote", "set-url", "--push", "origin", git("remote", "get-url", "origin"));
    git("remote", "set-url", "--push", "--add", "origin", path.join(root, "second.git"));
    expect(await repo.pushPlan(request.head, request.branch)).toEqual({ status: "unavailable" });
    expect(await repo.push(request)).toBe("changed");
    expect(git("ls-remote", "origin")).toBe("");
  });
  it("does not send private archives even if a later commit removed them", async () => {
    addRemote("origin");
    mkdirSync(path.join(root, ".zhiyuan"));
    write(".zhiyuan/notes", "仅限本机");
    git("add", ".zhiyuan/notes");
    git("commit", "-qm", "添加");
    git("rm", "-q", ".zhiyuan/notes");
    git("commit", "-qm", "移除");
    expect(await repo.push(await pushRequest("origin"))).toBe("protected");
    expect(git("ls-remote", "origin")).toBe("");
  });
  it("rechecks remote refs without scanning the worktree until the branch or HEAD changes", async () => {
    git("commit", "--allow-empty", "-qm", "初稿");
    addRemote("origin");
    const { head, branch } = await status();
    const fullRead = vi.spyOn(repo, "state");
    git("push", "-qu", "origin", "HEAD");
    expect(await repo.refreshRefs(head, branch)).toEqual({
      kind: "sync",
      sync: { state: "tracked", remote: "origin/" + branch, outgoing: [], behind: 0 }
    });
    expect(fullRead).not.toHaveBeenCalled();
    git("checkout", "-qb", "other");
    expect(await repo.refreshRefs(head, branch)).toMatchObject({ kind: "repository", head, branch: "other" });
    git("commit", "--allow-empty", "-qm", "新提交");
    expect(await repo.refreshRefs(head, "other")).toMatchObject({
      kind: "repository",
      head: git("rev-parse", "HEAD"),
      branch: "other"
    });
  });
  it("watches shared packed refs and the linked worktree HEAD, ignoring unrelated writes and disposal", async () => {
    git("commit", "--allow-empty", "-qm", "初稿");
    addRemote("origin");
    const linked = path.join(root, "linked");
    git("worktree", "add", "-q", "-b", "topic/nested", linked);
    git("-C", linked, "push", "-qu", "origin", "HEAD");
    git("pack-refs", "--all");
    const worktree = new WorkspaceGit(linked);
    const dirs = await worktree.referenceDirectories();
    expect(dirs).toHaveLength(2);
    const changed = vi.fn();
    const stop = watchReferences(dirs, changed);
    const waitForEvent = () => vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 2500 });
    try {
      await waitForEvent();
      changed.mockClear();
      write("linked/example.md", "未提交");
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(changed).not.toHaveBeenCalled();
      git("-C", linked, "add", "example.md");
      await waitForEvent();
      changed.mockClear();
      git("update-ref", "-d", "refs/remotes/origin/topic/nested");
      await waitForEvent();
      changed.mockClear();
      git("-C", linked, "checkout", "-q", "--detach");
      await waitForEvent();
    } finally {
      stop();
    }
    changed.mockClear();
    git("-C", linked, "checkout", "-q", "topic/nested");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(changed).not.toHaveBeenCalled();
  }, 10000);
  it("reads local push status without counting working files or assuming a remote is available", async () => {
    expect((await status()).sync.state).toBe("untracked");
    git("commit", "--allow-empty", "-qm", "初稿");
    addRemote("origin");
    expect((await status()).sync.state).toBe("untracked");
    git("push", "-qu", "origin", "HEAD");
    const branch = git("branch", "--show-current");
    const remote = "origin/" + branch;
    const synced = { state: "tracked", remote, outgoing: [], behind: 0 };
    write("memo.md", "待提交");
    git("add", "memo.md");
    write("memo.md", "继续写作");
    expect((await status()).sync).toEqual(synced);
    const hash = await commit("本地修改");
    expect((await status()).sync).toEqual({ ...synced, outgoing: [hash] });
    git("push", "-q", "origin", "HEAD");
    expect((await status()).sync).toEqual(synced);
    git("update-ref", "-d", "refs/remotes/" + remote);
    const missing = await status();
    expect(missing.sync.state).toBe("unknown");
    expect(missing.commits[0].hash).toBe(hash);
    git("checkout", "-q", "--detach");
    expect((await status()).sync.state).toBe("detached");
  });
  it("counts both sides of divergence and marks only commits missing on the target after a merge", async () => {
    git("commit", "--allow-empty", "-qm", "起点");
    addRemote("origin");
    git("push", "-qu", "origin", "HEAD");
    const branch = git("branch", "--show-current");
    const remote = "origin/" + branch;
    git("checkout", "-qb", "peer");
    git("commit", "--allow-empty", "-qm", "远端修改");
    git("push", "-q", "origin", "HEAD:refs/heads/" + branch);
    git("checkout", "-q", branch);
    expect((await status()).sync).toEqual({ state: "tracked", remote, outgoing: [], behind: 1 });
    git("commit", "--allow-empty", "-qm", "本地修改");
    const local = git("rev-parse", "HEAD");
    expect((await status()).sync).toEqual({ state: "tracked", remote, outgoing: [local], behind: 1 });
    git("merge", "--no-ff", "-qm", "合并", "peer");
    const merged = await status();
    expect(merged.sync).toEqual({ state: "tracked", remote, outgoing: [merged.head, local], behind: 0 });
  });
  it("checks the configured push destination when it differs from the upstream", async () => {
    git("commit", "--allow-empty", "-qm", "初稿");
    addRemote("origin");
    addRemote("fork");
    git("push", "-qu", "origin", "HEAD");
    git("config", "remote.pushDefault", "fork");
    git("config", "push.default", "current");
    git("commit", "--allow-empty", "-qm", "修改");
    const request = await pushRequest("fork");
    expect(await repo.push(request)).toBe("pushed");
    expect(git("rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/" + request.branch);
    expect(git("ls-remote", "--refs", "origin")).not.toContain(request.head);
    const info = await status();
    expect(info.sync).toEqual({ state: "tracked", remote: "fork/" + info.branch, outgoing: [], behind: 0 });
  });
  async function target(hash: string, file: string, side: "before" | "after"): Promise<GitRestoreRequest> {
    const { head, stagedKey } = await status();
    return { hash, file, side, head, stagedKey };
  }
  async function confirmed(request: GitRestoreRequest) {
    const preview = await repo.previewRestore(request);
    if (preview.status !== "ready") throw Error(preview.status);
    return { ...request, type: "restore" as const, key: preview.key };
  }
  it("restores either side of an older commit to the working file without changing history or the index", async () => {
    const file = "-a [读书].md";
    function revision(body: string) {
      write(file, body);
      git("--literal-pathspecs", "add", "--", file);
      git("commit", "-qm", body);
      return git("rev-parse", "HEAD");
    }
    const first = revision("初稿");
    const second = revision("二稿");
    const head = revision("三稿");
    write(file, "暂存草稿");
    git("--literal-pathspecs", "add", "--", file);
    const index = git("write-tree");
    for (const [hash, side, expected] of [
      [second, "before", "初稿"],
      [second, "after", "二稿"],
      [first, "after", "初稿"]
    ] as const) {
      const request = await target(hash, file, side);
      const action = await confirmed(request);
      await repo.change(action);
      expect(readFileSync(path.join(root, file), "utf8")).toBe(expected);
      expect(git("write-tree")).toBe(index);
      expect(git("rev-parse", "HEAD")).toBe(head);
      expect((await repo.previewRestore(request)).status).toBe("same");
      await expect(repo.change(action)).rejects.toThrow();
      git("--literal-pathspecs", "restore", "--", file);
    }
  });
  it("reverts a single hunk past other edits but refuses overlap, stale confirmation and whole-file data loss", async () => {
    const file = "日程.md";
    const before = "# 安排\n\n周三出发\n\n## 细节\n\n准备资料\n\n## 时间\n\n下周见\n";
    const after = before.replace("周三", "周四").replace("下周", "明天");
    write(file, before);
    await update("stage", file);
    await commit("原稿");
    write(file, after);
    await update("stage", file);
    const hash = await commit("改两处");
    const { fromA, fromB } = textChanges(before, after)[0];
    const request = await target(hash, file, "before");
    const partial = { ...request, side: "before" as const, chunk: { fromA, fromB } };
    const stale = await confirmed(request);
    const current = "开头\n\n" + after + "末尾\n";
    write(file, current);
    expect(await repo.previewRestore(request)).toEqual({ status: "unstaged" });
    await expect(repo.change(stale)).rejects.toThrow();
    const older = await confirmed(partial);
    write(file, current + "再写\n");
    await expect(repo.change(older)).rejects.toThrow();
    expect(readFileSync(path.join(root, file), "utf8")).toBe(current + "再写\n");
    await repo.change(await confirmed(partial));
    expect(readFileSync(path.join(root, file), "utf8")).toBe(current.replace("周四", "周三") + "再写\n");
    expect(git("show", ":" + file)).toBe(after.trim());
    write(file, after.replace("周四", "周六"));
    expect((await repo.previewRestore(partial)).status).toBe("overlap");
    await expect(repo.previewRestore({ ...partial, side: "after" } as unknown as GitRestoreRequest)).rejects.toThrow();
    await expect(repo.previewRestore({ ...request, file: "../outside.md" })).rejects.toThrow();
    await expect(repo.previewRestore({ ...request, hash: "HEAD" })).rejects.toThrow();
  });
  it("can recreate a removed note under missing folders, never through redirects or over a colliding file", async () => {
    const file = "旧目录/记录.md";
    mkdirSync(path.join(root, "旧目录"));
    write(file, "旧稿");
    await update("stage", file);
    await commit("记录");
    git("rm", file);
    const hash = await commit("删除");
    const request = await target(hash, file, "before");
    expect((await repo.previewRestore(await target(hash, file, "after"))).status).toBe("unavailable");
    const action = await confirmed(request);
    await repo.change(action);
    expect(readFileSync(path.join(root, file), "utf8")).toBe("旧稿");
    expect(git("ls-files", file)).toBe("");
    write(file, "新文档");
    await expect(repo.change(action)).rejects.toThrow();
    expect(readFileSync(path.join(root, file), "utf8")).toBe("新文档");
    rmSync(path.join(root, "旧目录"), { recursive: true });
    mkdirSync(path.join(root, "其他"));
    symlinkSync(path.join(root, "其他"), path.join(root, "旧目录"), "junction");
    await expect(repo.change(action)).rejects.toThrow();
    expect(() => readFileSync(path.join(root, "其他/记录.md"))).toThrow();
  });
  it("rejects binary content, hidden workspaces and replacements disguised by the index", async () => {
    write("草稿.md", "初稿");
    write("图片.png", Buffer.from([137, 0, 78]));
    mkdirSync(path.join(root, ".cache"));
    write(".cache/笔记.md", "旧稿");
    git("add", "--all");
    const first = await commit("归档");
    expect((await repo.previewRestore(await target(first, "图片.png", "after"))).status).toBe("unavailable");
    await expect(repo.previewRestore(await target(first, ".cache/笔记.md", "after"))).rejects.toThrow();
    write("草稿.md", "第二稿");
    await update("stage", "草稿.md");
    const hash = await commit("修改");
    git("update-index", "--assume-unchanged", "草稿.md");
    write("草稿.md", "外部写入的第三稿");
    expect((await repo.previewRestore(await target(hash, "草稿.md", "before"))).status).toBe("unstaged");
    expect(readFileSync(path.join(root, "草稿.md"), "utf8")).toBe("外部写入的第三稿");
  });
  it("binds file restoration to the displayed branch, staged content and exact target", async () => {
    write("a.md", "旧");
    write("b.md", "旧");
    git("add", ".");
    await commit("新建");
    write("a.md", "新");
    write("b.md", "新");
    git("add", ".");
    const head = await commit("更新");
    const action = await confirmed(await target(head, "a.md", "before"));
    await expect(repo.change({ ...action, file: "b.md" })).rejects.toThrow();
    await expect(repo.change({ ...action, key: "invalid" })).rejects.toThrow();
    git("checkout", "-qb", "other");
    await expect(repo.change(action)).rejects.toThrow();
    const fresh = await confirmed(await target(head, "a.md", "before"));
    write("b.md", "别的修改");
    await update("stage", "b.md");
    await expect(repo.change(fresh)).rejects.toThrow();
    expect(readFileSync(path.join(root, "a.md"), "utf8")).toBe("新");
    expect(git("show", ":b.md")).toBe("别的修改");
  });
  it("distinguishes new, staged and working content and reads initial and subsequent commits", async () => {
    const file = "随笔 1.md";
    expect((await status()).files).toEqual([]);
    write(file, "草稿");
    expect(await repo.compare(null, "working", file)).toMatchObject({ before: null, after: "草稿" });
    await update("stage", file);
    await update("unstage", file);
    expect(readFileSync(path.join(root, file), "utf8")).toBe("草稿");
    await update("stage", file);
    const first = await commit("添加随笔");
    expect((await repo.commitDetails(first)).files).toMatchObject([{ file, code: "A" }]);
    expect(await repo.compare(first, "commit", file)).toMatchObject({ before: null, after: "草稿" });
    write(file, "第二稿");
    await update("stage", file);
    write(file, "暂未确认");
    expect((await status()).files.map((r) => r.area)).toEqual(["staged", "working"]);
    expect(await repo.compare(null, "staged", file)).toMatchObject({ before: "草稿", after: "第二稿" });
    expect(await repo.compare(null, "working", file)).toMatchObject({ before: "第二稿", after: "暂未确认" });
    const next = await commit("修改随笔");
    expect(await repo.compare(next, "commit", file)).toMatchObject({ before: "草稿", after: "第二稿" });
    expect((await repo.log(next, 1)).commits[0].hash).toBe(first);
    expect(git("show", "HEAD:" + file)).toBe("第二稿");
  });
  it("keeps paged titles short and reads the full message of the selected revision", async () => {
    const title = "重新整理旧码头的活动安排和沿河路线，保留所有访谈中的关键细节";
    const message = title + "\n\n调整到场时间。\n\n" + "场地与路线".repeat(500) + "\n结束。";
    write("活动.md", "摘要");
    await update("stage", "活动.md");
    const hash = await commit(message);
    const [entry] = (await status()).commits;
    expect(entry.subject).toBe(title);
    expect(entry).not.toHaveProperty("message");
    expect(await repo.commitDetails(hash)).toEqual({
      hash,
      message,
      files: [{ file: "活动.md", area: "commit", code: "A" }]
    });
    git("commit", "--allow-empty", "-m", "只记录决定", "-m", "地点维持不变。");
    expect(await repo.commitDetails((await status()).head)).toMatchObject({
      message: "只记录决定\n\n地点维持不变。",
      files: []
    });
    expect((await repo.commitDetails(hash)).message).toBe(message);
  });

  it("treats file arguments literally, handles renames and never deletes the working copy when unstaging", async () => {
    const file = "-a [1].md",
      other = "-a 1.md";
    write(file, "a");
    write(other, "b");
    await update("stage", file);
    expect((await status()).files.filter((r) => r.area === "staged").map((x) => x.file)).toEqual([file]);
    await commit("add");
    git("mv", "--", file, "移动.markdown");
    const rename = await commit("rename");
    expect((await repo.commitDetails(rename)).files).toMatchObject([
      { file: "移动.markdown", previous: file, code: "R" }
    ]);
    expect(await repo.compare(rename, "commit", "移动.markdown")).toMatchObject({ before: "a", after: "a" });
    rmSync(path.join(root, "移动.markdown"));
    await update("stage", "移动.markdown");
    expect(await repo.compare(null, "staged", "移动.markdown")).toMatchObject({ before: "a", after: null });
    await update("unstage", "移动.markdown");
    expect((await status()).files).toContainEqual(expect.objectContaining({ code: "D", area: "working" }));
  });
  it("never stages task history and refuses changes to an unseen index", async () => {
    mkdirSync(path.join(root, ".zhiyuan"));
    write(".zhiyuan/private", "secret");
    write("public.md", "ok");
    expect((await status()).files).toHaveLength(1);
    await expect(update("stage", ".zhiyuan/private")).rejects.toThrow();
    await update("stage", "public.md");
    const { head, stagedKey } = await status();
    git("add", ".zhiyuan/private");
    expect((await status()).blocked).toBe(true);
    await expect(repo.change({ type: "commit", head, stagedKey, message: "do not commit" })).rejects.toThrow(
      "Index changed"
    );
    await expect(commit("do not commit")).rejects.toThrow();
    await expect(repo.compare(null, "working", "../file")).rejects.toThrow();
    await expect(repo.commitDetails("--help")).rejects.toThrow();
    mkdirSync(path.join(root, "notes"));
    const child = new WorkspaceGit(path.join(root, "notes"));
    expect((await child.state()).kind).toBe("nested");
    await expect(child.change({ type: "init" })).rejects.toThrow();
  });
  it("rechecks the preview and branch even if HEAD and index stayed unchanged", async () => {
    const file = "draft.md";
    write(file, "one");
    await update("stage", file);
    const head = await commit("initial");
    write(file, "two");
    const { worktreeKey } = await repo.compare(null, "working", file);
    write(file, "three");
    await expect(
      repo.change({ type: "stage", file, head, stagedKey: (await status()).stagedKey, worktreeKey })
    ).rejects.toThrow("Working file changed");
    expect(git("show", ":" + file)).toBe("one");
    await update("stage", file);
    const { stagedKey } = await status();
    git("checkout", "-qb", "elsewhere");
    await expect(repo.change({ type: "commit", head, stagedKey, message: "stale" })).rejects.toThrow("Index changed");
    expect((await status()).head).toBe(head);
  });
  it("compares merges with the first parent and blocks unresolved conflicts", async () => {
    const file = "draft.md";
    write(file, "one");
    await update("stage", file);
    await commit("initial");
    const { branch } = await status();
    git("checkout", "-qb", "other");
    write(file, "two");
    git("commit", "-qam", "topic");
    git("checkout", "-q", branch);
    write("other.md", "own");
    git("add", "other.md");
    git("commit", "-qm", "own");
    git("merge", "--no-ff", "-m", "join", "other");
    const { head } = await status();
    expect((await repo.commitDetails(head)).files).toMatchObject([{ file, code: "M" }]);
    expect(await repo.compare(head, "commit", file)).toMatchObject({ before: "one", after: "two" });
    write(file, "three");
    git("commit", "-qam", "ours");
    git("checkout", "-q", "other");
    write(file, "four");
    git("commit", "-qam", "theirs");
    expect(() => git("merge", "-m", "conflict", branch)).toThrow();
    expect(await status()).toMatchObject({
      blocked: true,
      files: [
        { file, code: "U" },
        { file: "other.md", code: "A", area: "staged" }
      ]
    });
    await expect(commit("unresolved")).rejects.toThrow("Cannot commit");
    // The merge commit belongs to the other branch. Check it separately from the conflicted path here.
    await expect(repo.previewRestore(await target(head, file, "before"))).rejects.toThrow();
    const conflicted = await target((await status()).head, file, "before");
    expect(await repo.previewRestore(conflicted)).toEqual({ status: "unavailable" });
    expect(await repo.compare(null, "working", file)).toMatchObject({ kind: "conflict" });
    await expect(update("stage", file)).rejects.toThrow("File changed");
  });
  it("bounds large files and refuses to follow worktree symlinks", async () => {
    write("image.png", Buffer.from([1, 0, 2]));
    expect(await repo.compare(null, "working", "image.png")).toMatchObject({ kind: "binary" });
    write("large.md", Buffer.alloc(2 * 1024 * 1024 + 1, 65));
    expect(await repo.compare(null, "working", "large.md")).toMatchObject({ kind: "large" });
    if (process.platform !== "win32") {
      symlinkSync(path.join(root, ".git/config"), path.join(root, "link.md"));
      expect(await repo.compare(null, "working", "link.md")).toMatchObject({ kind: "unsupported" });
    }
  });
});
