import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { WorkspaceGit } from "../../apps/desktop/src/main/git/repository";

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
