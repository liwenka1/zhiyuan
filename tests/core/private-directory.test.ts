import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  linkSync,
  mkdirSync,
  unlinkSync,
  existsSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, afterEach, it, expect } from "vitest";
import { WorkspaceGit } from "../../apps/desktop/src/main/git/repository";
let root: string, git: WorkspaceGit, exclude: string;
const run = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")))
  });
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "zy-local-")));
  run("init", "-q");
  git = new WorkspaceGit(root);
  exclude = path.join(root, ".git/info/exclude");
  mkdirSync(path.dirname(exclude), { recursive: true });
  writeFileSync(exclude, "# keep\r\n*.old");
  mkdirSync(path.join(root, ".zhiyuan"));
  writeFileSync(path.join(root, ".zhiyuan", "task.json"), "{}");
  writeFileSync(path.join(root, "visible.md"), "qa");
});
afterEach(() => rmSync(root, { force: true, recursive: true }));
it("only appends a local rule on request, once, and prevents external staging", async () => {
  const before = readFileSync(exclude, "utf8");
  expect((await git.privacy()).state).toBe("exposed");
  expect(readFileSync(exclude, "utf8")).toBe(before);
  for (let n = 0; n < 2; n++) expect((await git.privacy(true)).state).toBe("ignored");
  expect(readFileSync(exclude, "utf8")).toBe(before + "\r\n/.zhiyuan/\r\n");
  expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  run("add", "-A");
  expect(run("ls-files").trim()).toBe("visible.md");
});
it("leaves the local rule alone if the files were staged after the warning appeared", async () => {
  const before = readFileSync(exclude, "utf8");
  expect((await git.privacy()).state).toBe("exposed");
  run("add", ".zhiyuan/task.json");
  expect((await git.privacy(true)).state).toBe("tracked");
  expect(readFileSync(exclude, "utf8")).toBe(before);
  expect(run("ls-files")).toContain("task.json");
});
it("only creates a missing local exclusion file on an explicit request", async () => {
  unlinkSync(exclude);
  expect((await git.privacy()).state).toBe("exposed");
  expect(existsSync(exclude)).toBe(false);
  expect((await git.privacy(true)).state).toBe("ignored");
  expect(readFileSync(exclude, "utf8")).toBe("/.zhiyuan/\n");
  expect(existsSync(path.join(root, ".zhiyuan/.gitignore"))).toBe(false);
  expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
});
it("does not untrack data or change rules that already protect it", async () => {
  run("add", "-f", ".zhiyuan/task.json");
  writeFileSync(path.join(root, ".gitignore"), ".zhiyuan/\n");
  expect((await git.privacy(true)).state).toBe("tracked");
  expect(run("ls-files")).toContain("task.json");
  expect(readFileSync(exclude, "utf8")).not.toContain(".zhiyuan");
});
it("detects a higher priority negation and leaves the project file as-is", async () => {
  writeFileSync(path.join(root, ".gitignore"), "!/.zhiyuan/\n");
  expect((await git.privacy(true)).state).toBe("overridden");
  expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toBe("!/.zhiyuan/\n");
});
it("never writes into a parent repository or a linked exclusion target", async () => {
  const nested = path.join(root, "sub");
  mkdirSync(nested);
  expect((await new WorkspaceGit(nested).privacy(true)).state).toBe("manual");
  const target = path.join(root, "visible.md");
  unlinkSync(exclude);
  linkSync(target, exclude);
  expect((await git.privacy(true)).state).toBe("manual");
  if (process.platform !== "win32") {
    unlinkSync(exclude);
    symlinkSync(target, exclude);
    expect((await git.privacy(true)).state).toBe("manual");
  }
  expect(readFileSync(target, "utf8")).toBe("qa");
});
it("keeps linked worktrees manual, including a missing private directory", async () => {
  run("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "commit", "-qm", "test", "--allow-empty");
  const tree = path.join(root, "other");
  run("worktree", "add", "-q", "--detach", tree);
  expect((await new WorkspaceGit(tree).privacy(true)).state).toBe("manual");
  expect(readFileSync(exclude, "utf8")).not.toContain(".zhiyuan");
});
