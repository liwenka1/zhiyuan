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
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { watchProtection } from "../../apps/desktop/src/main/git/workspace-protection";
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
const guards: ReturnType<typeof watchProtection>[] = [];
function observe(enabled = () => true, valid = () => true) {
  const receive = vi.fn();
  const guard = watchProtection(root, valid, enabled, receive);
  guards.push(guard);
  return { ...guard, receive };
}
afterEach(() => {
  for (const guard of guards.splice(0)) guard.stop();
  rmSync(root, { force: true, recursive: true });
});
it("appends the local rule only once and prevents accidental staging", async () => {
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
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
});
it("never writes into a parent repository or a linked exclusion target", async () => {
  const nested = path.join(root, "sub");
  mkdirSync(nested);
  mkdirSync(path.join(nested, ".zhiyuan"));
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
  expect((await new WorkspaceGit(tree).privacy(true)).state).toBe("outside");
  mkdirSync(path.join(tree, ".zhiyuan"));
  expect((await new WorkspaceGit(tree).privacy(true)).state).toBe("manual");
  expect(readFileSync(exclude, "utf8")).not.toContain(".zhiyuan");
});

it("protects an existing private directory automatically without changing project files", async () => {
  const { receive } = observe();
  await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(expect.objectContaining({ state: "ignored" })), {
    timeout: 3500
  });
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old\r\n/.zhiyuan/\r\n");
  expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  expect(run("add", "--dry-run", "-A")).not.toContain(".zhiyuan");
});
it("does not write to an ordinary repository until the first private directory appears", async () => {
  rmSync(path.join(root, ".zhiyuan"), { recursive: true });
  const guard = observe();
  expect((await guard.check()).state).toBe("outside");
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
  mkdirSync(path.join(root, ".zhiyuan"));
  writeFileSync(path.join(root, ".zhiyuan", "history"), "private");
  await vi.waitFor(() => expect(readFileSync(exclude, "utf8")).toContain("/.zhiyuan/"), { timeout: 3500 });
  expect(run("add", "--dry-run", "-A")).not.toContain(".zhiyuan");
});
it("notices external initialization even if no Git view has opened", async () => {
  rmSync(path.join(root, ".git"), { recursive: true });
  const guard = observe();
  expect((await guard.check()).state).toBe("outside");
  expect(existsSync(path.join(root, ".git"))).toBe(false);
  run("init", "-q");
  await vi.waitFor(() => expect(readFileSync(exclude, "utf8")).toContain("/.zhiyuan/"), { timeout: 3500 });
});
it("honours opt-out, invalidates running probes, and keeps existing exclusions on disable", async () => {
  let enabled = true;
  const guard = observe(() => enabled);
  enabled = false;
  await guard.refresh();
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
  enabled = true;
  expect((await guard.refresh()).state).toBe("ignored");
  enabled = false;
  await guard.refresh();
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old\r\n/.zhiyuan/\r\n");
});
it("stops a probe after switching or closing the workspace", async () => {
  let valid = true;
  const guard = observe(
    () => true,
    () => valid
  );
  const pending = guard.check();
  valid = false;
  guard.stop();
  await pending;
  expect(guard.receive).not.toHaveBeenCalled();
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
});
it("respects explicit local negation and does not duplicate rules after retry", async () => {
  const local = "# note\n/.zhiyuan/\n!/.zhiyuan/\n";
  writeFileSync(exclude, local);
  const guard = observe();
  expect((await guard.check()).state).toBe("overridden");
  expect((await guard.refresh()).state).toBe("overridden");
  expect(readFileSync(exclude, "utf8")).toBe(local);
  writeFileSync(exclude, "# note\n");
  expect((await guard.refresh()).state).toBe("ignored");
  expect(readFileSync(exclude, "utf8")).toBe("# note\n/.zhiyuan/\n");
});
it("never follows a redirected private folder and keeps the target intact", async () => {
  const folder = path.join(root, ".zhiyuan");
  rmSync(folder, { recursive: true });
  const dest = path.join(root, "other");
  mkdirSync(dest);
  symlinkSync(dest, folder, process.platform === "win32" ? "junction" : "dir");
  expect((await observe().check()).state).toBe("manual");
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
});
it("can retry a failed write without reporting false success or modifying unreadable rules", async () => {
  writeFileSync(exclude, "unsafe\0entry");
  const guard = observe();
  expect((await guard.check()).state).toBe("error");
  expect(readFileSync(exclude, "utf8")).toBe("unsafe\0entry");
  writeFileSync(exclude, "");
  expect((await guard.refresh()).state).toBe("ignored");
  expect(readFileSync(exclude, "utf8")).toBe("/.zhiyuan/\n");
});

it("does not change an existing shared exclusion or add another in the local file", async () => {
  const project = path.join(root, ".gitignore");
  writeFileSync(project, "# Shared\n/.zhiyuan/\n");
  const guard = observe();
  expect((await guard.check()).state).toBe("ignored");
  expect(readFileSync(project, "utf8")).toBe("# Shared\n/.zhiyuan/\n");
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
});
it("reports staged content even after the working copy has been deleted", async () => {
  run("add", "-f", ".zhiyuan/task.json");
  rmSync(path.join(root, ".zhiyuan"), { recursive: true });
  expect((await observe().check()).state).toBe("tracked");
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
  expect(run("ls-files")).toContain(".zhiyuan/task.json");
});

it("returns the latest warning to callers waiting on a superseded startup check", async () => {
  run("add", "-f", ".zhiyuan/task.json");
  const guard = observe();
  const checks = await Promise.all([guard.check(), guard.refresh(), guard.refresh()]);
  expect(checks.map((result) => result.state)).toEqual(["tracked", "tracked", "tracked"]);
  expect(readFileSync(exclude, "utf8")).toBe("# keep\r\n*.old");
});
