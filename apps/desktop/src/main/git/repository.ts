import { localExclude } from "./private-directory";
import type { PrivateGitInfo } from "@shared/git";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitAction,
  GitArea,
  GitCommit,
  GitCommitDetails,
  GitComparison,
  GitFile,
  GitLog,
  GitPushPlan,
  GitPushRequest,
  GitPushResult,
  GitPullPreview,
  GitPullRequest,
  GitPullResult,
  GitRestorePreview,
  GitRestoreRequest,
  GitState,
  GitSync
} from "@shared/git";

import { applyRestore, inspectTarget, planRestore, type RestorePlan } from "./restore";
import { branchRefs, preparePush, pushCommit } from "./push";
import { applyPull, planPull, type PullContext } from "./pull";
import { conflictBlocks, resolveBlocks } from "@shared/git-conflicts";
import { writeExistingFile } from "../file-system/guarded-write";

const run = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const pageSize = 40;
const maxText = 2 * 1024 * 1024;
const conflicts = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function validFile(file: string) {
  return (
    typeof file === "string" &&
    !/[\\\0]/.test(file) &&
    !path.isAbsolute(file) &&
    file
      .split("/")
      .every(
        (segment) =>
          segment && segment !== "." && segment !== ".." && ![".git", ".zhiyuan"].includes(segment.toLowerCase())
      )
  );
}
function entry(file: string, area: GitArea, code: string, previous?: string): GitFile {
  const mark = code === "?" ? "A" : code[0];
  if (!"AMDRCUT".includes(mark)) throw new Error("Invalid repository status");
  return { file, area, code: mark as GitFile["code"], previous };
}
function fields(data: Buffer) {
  const parts = utf8.decode(data).split("\0");
  if (parts.pop() !== "") throw new Error("Incomplete Git response");
  return parts;
}

// In -z status the destination of a rename precedes its original path.
// The history command uses the reverse order. Paths can contain tabs and newlines.
function workingFiles(data: Buffer) {
  const parts = fields(data),
    files: GitFile[] = [];
  let blocked = false;
  for (let i = 0; i < parts.length; i++) {
    const record = parts[i],
      status = record.slice(0, 2),
      file = record.slice(3);
    const previous = /[RC]/.test(status) ? parts[++i] : undefined;
    if (!validFile(file) || (previous !== undefined && !validFile(previous))) {
      if (!" ?".includes(status[0])) blocked = true;
      continue;
    }
    if (conflicts.has(status)) {
      files.push(entry(file, "working", "U"));
      blocked = true;
      continue;
    }
    if (!" ?".includes(status[0]))
      files.push(entry(file, "staged", status[0], /[RC]/.test(status[0]) ? previous : undefined));
    if (status[1] !== " ") files.push(entry(file, "working", status[1], /[RC]/.test(status[1]) ? previous : undefined));
  }
  return { files, blocked };
}

function changedFiles(data: Buffer) {
  const parts = fields(data),
    files: GitFile[] = [];
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++],
      previous = /^[RC]/.test(code) ? parts[i++] : undefined,
      file = parts[i++];
    if (validFile(file) && (!previous || validFile(previous))) files.push(entry(file, "commit", code, previous));
  }
  return files;
}

function gitEnv() {
  // A terminal may have exported another repository's index or working tree.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
}

export class WorkspaceGit {
  constructor(
    private root: string,
    private valid: () => boolean = () => true
  ) {}
  private async git(args: string[], maxBuffer = 16 * 1024 * 1024): Promise<Buffer> {
    if (!this.valid()) throw new Error("Workspace changed");
    const result = await run(
      "git",
      [
        "--no-pager",
        ...(args[0] === "check-ignore" ? [] : ["--literal-pathspecs"]),
        "-c",
        "core.fsmonitor=false",
        "-c",
        "color.ui=false",
        ...args
      ],
      {
        cwd: this.root,
        encoding: "buffer",
        windowsHide: true,
        timeout: ["push", "fetch"].includes(args[0]) ? 120000 : 20000,
        maxBuffer,
        env: gitEnv()
      }
    );
    if (!this.valid()) throw new Error("Workspace changed");
    return result.stdout;
  }
  private async text(args: string[]) {
    return (await this.git(args)).toString("utf8").replace(/\r?\n$/, "");
  }

  private async location() {
    try {
      const top = await this.text(["rev-parse", "--show-toplevel"]);
      return (await realpath(top)) === (await realpath(this.root)) ? ("repository" as const) : ("nested" as const);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing" as const;
      const stderr = String((e as { stderr?: Buffer }).stderr ?? "");
      if (stderr.includes("not a git repository")) {
        const existing = await lstat(path.join(this.root, ".git")).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
          return null;
        });
        if (!existing) return "uninitialized" as const;
      }
      throw e;
    }
  }
  async privacy(enable = false): Promise<PrivateGitInfo> {
    const outside: PrivateGitInfo = { state: "outside", exists: false, ignored: false };
    const root = await realpath(this.root);
    const info = await lstat(path.join(root, ".zhiyuan")).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
      return undefined;
    });
    const exists = !!info;
    const location = await this.location();
    if (location === "uninitialized") return outside;
    if (location === "missing") {
      if (exists && (await lstat(path.join(root, ".git")).catch(() => null))) throw new Error("Git unavailable");
      return outside;
    }
    const tracked = (await this.git(["ls-files", "--cached", "-z", "--", ".zhiyuan"])).length > 0;
    if (!exists && !tracked) return outside;
    if (info && !info.isDirectory()) return { exists, ignored: false, state: tracked ? "tracked" : "manual" };
    // Match the directory itself. A wildcard covering only its children may still expose exceptions.
    const matches = (flag: "-q" | "-v") =>
      this.git(["check-ignore", "--no-index", flag, "--", ".zhiyuan"]).then(
        () => true,
        (err) => {
          if (err.code !== 1) throw err;
          return false;
        }
      );
    const ignored = await matches("-q");
    if (tracked || ignored) return { exists, ignored, state: tracked ? "tracked" : "ignored" };
    if (location !== "repository" || !localExclude(root, false)) return { exists, ignored, state: "manual" };
    // With -v Git also reports explicit negations. Never silently override them, even in info/exclude.
    if (await matches("-v")) return { exists, ignored, state: "overridden" };
    if (!enable) return { exists, ignored, state: "exposed" };
    const current = await lstat(path.join(root, ".zhiyuan"));
    if (
      !current.isDirectory() ||
      current.dev !== info?.dev ||
      current.ino !== info.ino ||
      !this.valid() ||
      !localExclude(root, true)
    )
      throw new Error("Cannot change local exclusions");
    const verified = await matches("-q");
    return { exists, ignored: verified, state: verified ? "ignored" : "overridden" };
  }
  private async requireRoot() {
    if ((await this.location()) !== "repository") throw new Error("Open the repository root");
  }
  private async head() {
    return this.text(["rev-parse", "--verify", "--quiet", "HEAD"]).catch((e) => {
      if (e.code === 1) return "";
      throw e;
    });
  }
  private async page(head: string, offset: number): Promise<GitLog> {
    if (!head) return { commits: [], more: false };
    if (!oid.test(head) || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid log position");
    const records = fields(
      await this.git([
        "log",
        "-z",
        "--no-show-signature",
        "--format=%H%x00%an%x00%at%x00%s",
        "--skip=" + offset,
        "--max-count=" + (pageSize + 1),
        head,
        "--"
      ])
    );
    const commits: GitCommit[] = [];
    for (let i = 0; i < records.length; i += 4) {
      commits.push({
        hash: records[i],
        author: records[i + 1],
        time: Number(records[i + 2]) * 1000,
        subject: records[i + 3]
      });
    }
    return { commits: commits.slice(0, pageSize), more: commits.length > pageSize };
  }
  async log(head: string, offset: number) {
    await this.requireRoot();
    if (!head || head !== (await this.head())) throw new Error("Branch changed");
    return this.page(head, offset);
  }
  private async branch() {
    const name = await this.text(["symbolic-ref", "-q", "HEAD"]).catch((e) => {
      if (e.code === 1) return "";
      throw e;
    });
    return name.startsWith("refs/heads/") ? name.slice("refs/heads/".length) : "";
  }
  private status() {
    return this.git([
      "status",
      "--porcelain=v1",
      "--renames",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none",
      "--"
    ]);
  }
  private async changes() {
    const [ref, status, index, merge] = await Promise.all([
      this.branch(),
      this.status(),
      this.git(["diff", "--cached", "--raw", "--no-abbrev", "--no-ext-diff", "--no-textconv", "-z", "--"]),
      this.text(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).catch((e) => {
        if (e.code === 1) return "";
        throw e;
      })
    ]);
    // Two branches can point to the same commit with the same staged tree.
    const stagedKey = createHash("sha256")
      .update(ref)
      .update("\0")
      .update(merge)
      .update("\0")
      .update(index)
      .digest("hex");
    return { ...workingFiles(status), ref, stagedKey, merging: !!merge };
  }
  async fileStatus() {
    if (!(await lstat(path.join(this.root, ".git")).catch(() => null))) return null;
    if ((await this.location()) !== "repository") return null;
    const [{ files, stagedKey, merging, ref }, head] = await Promise.all([this.changes(), this.head()]);
    return { files, stagedKey, merging, branch: ref, head };
  }
  // Use only local remote-tracking refs. Reading history must never fetch or prompt for credentials.
  private async syncStatus(head: string, branch: string): Promise<GitSync> {
    if (!branch) return { state: "detached" };
    if (!head) return { state: "untracked" };
    try {
      const { tracking: target } = await branchRefs((args) => this.text(args), head, branch);
      if (!target?.startsWith("refs/remotes/")) return { state: "untracked" };
      const remote = target.slice("refs/remotes/".length);
      const [shallow, tip] = (
        await this.text(["rev-parse", "--is-shallow-repository", "--verify", "--quiet", target + "^{commit}"])
      ).split("\n");
      if (!oid.test(tip)) return { state: "unknown" };
      const outgoing: string[] = [];
      let behind = 0;
      if (head !== tip) {
        // Compare reachability, not the position in a log page. Merges can interleave
        // local commits and commits that are already on the remote branch.
        const difference = await this.text(["rev-list", "--left-right", head + "..." + tip, "--"]);
        for (const line of difference.split("\n")) {
          if (line.startsWith("<")) outgoing.push(line.slice(1));
          else if (line.startsWith(">")) behind++;
        }
        if (shallow === "true" && outgoing.length && behind) return { state: "unknown" };
      }
      return { state: "tracked", remote, outgoing, behind };
    } catch (error) {
      if (!this.valid()) throw error;
      // A missing tracking ref must not block local staging, commits, or history.
      return { state: "unknown" };
    }
  }
  async state(): Promise<GitState> {
    const kind = await this.location();
    if (kind !== "repository") return { kind };
    const head = await this.head();
    const [{ ref, ...changes }, log] = await Promise.all([this.changes(), this.page(head, 0)]);
    const sync = await this.syncStatus(head, ref);
    return { kind, head, branch: ref || head.slice(0, 8), sync, ...changes, ...log };
  }
  async referenceDirectories() {
    await this.requireRoot();
    // A linked worktree has its own HEAD but shares branch refs with the main checkout.
    const dirs = (await this.text(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])).split(
      "\n"
    );
    if (dirs.length !== 2 || !dirs.every((dir) => path.isAbsolute(dir))) throw new Error("Invalid Git directories");
    return [...new Set(dirs)];
  }
  async refreshRefs(head: string, branch: string) {
    await this.requireRoot();
    const [current, ref] = await Promise.all([this.head(), this.branch()]);
    if (current !== head || (ref || current.slice(0, 8)) !== branch) return this.state();
    // A push or fetch only changes tracking data. Avoid scanning the worktree or reading the log.
    return { kind: "sync" as const, sync: await this.syncStatus(current, ref) };
  }
  async pushPlan(head: string, branch: string): Promise<GitPushPlan> {
    try {
      await this.requireRoot();
      const [current, ref] = await Promise.all([this.head(), this.branch()]);
      if (!current || !ref || current !== head || ref !== branch) return { status: "changed" };
      const state = await this.changes();
      if (state.merging || state.blocked) return { status: "unavailable" };
      return await preparePush((args) => this.text(args), this.root, current, ref);
    } catch {
      return { status: "unavailable" };
    }
  }
  private pullContext(): PullContext {
    return {
      root: this.root,
      git: this.git.bind(this),
      text: this.text.bind(this),
      current: async () => ({ head: await this.head(), branch: await this.branch() }),
      validPath: validFile,
      resolve: this.resolveConflict.bind(this)
    };
  }
  async previewPull(head: string, branch: string, resumeKey?: string): Promise<GitPullPreview> {
    try {
      await this.requireRoot();
      const preview = await planPull(this.pullContext(), head, branch, resumeKey === undefined);
      if (resumeKey !== undefined && (preview.status !== "ready" || preview.key !== resumeKey))
        return { status: "changed" };
      return preview;
    } catch {
      return { status: "unavailable" };
    }
  }
  async comparePull(head: string, branch: string, key: string, file: string): Promise<GitComparison> {
    // Reproduce the preview from local refs. Never take an arbitrary tree or
    // blob ID from the renderer, and never fetch to display a comparison.
    if (typeof key !== "string" || !key || !validFile(file)) throw Error("Invalid comparison");
    const plan = await this.previewPull(head, branch, key);
    if (plan.status !== "ready" || plan.key !== key || !plan.ahead || plan.conflicts.some((c) => c.file === file))
      throw Error("Preview changed");
    const row = plan.files.find((row) => row.file === file);
    if (!row) throw Error("File list changed");
    return this.readComparison(plan.tree, head, row);
  }
  async pull(request: GitPullRequest): Promise<GitPullResult> {
    try {
      await this.requireRoot();
      return await applyPull(this.pullContext(), request);
    } catch {
      return "failed";
    }
  }
  async push(request: GitPushRequest): Promise<GitPushResult> {
    try {
      const plan = await this.pushPlan(request.head, request.branch);
      if (plan.status !== "ready") return "changed";
      const target = plan.targets.find((entry) => entry.key === request.key);
      if (!target) return "changed";
      return await pushCommit((args) => this.text(args), request, target, plan.publish);
    } catch {
      return "failed";
    }
  }
  // Merge commits are compared to their first parent. The root commit has an empty left side.
  private async revision(hash: string) {
    if (typeof hash !== "string" || !oid.test(hash)) throw new Error("Invalid revision");
    await this.git(["merge-base", "--is-ancestor", hash, "HEAD"]);
    const [, parent] = (await this.text(["rev-list", "--parents", "-n", "1", hash, "--"])).split(" ");
    const changes = await this.git([
      "diff-tree",
      "--no-commit-id",
      "--no-ext-diff",
      "--no-textconv",
      "-r",
      "-M",
      "--name-status",
      "-z",
      "--root",
      ...(parent ? [parent] : []),
      hash,
      "--"
    ]);
    return { parent, files: changedFiles(changes) };
  }
  // Link only an explicit commit receipt from this turn that belongs to this
  // checkout and touches at least one independently verified file.
  async relatedCommit(short: string, files: Set<string>) {
    if (!/^[a-f0-9]{7,64}$/.test(short)) return;
    await this.requireRoot();
    const full = await this.text(["rev-parse", "--verify", short + "^{commit}"]);
    const revision = await this.revision(full);
    return revision.files.some((change) => files.has(change.file)) ? full : undefined;
  }
  // Keep log pages lightweight. Read the original multiline message only for a selected commit.
  async commitDetails(hash: string): Promise<GitCommitDetails> {
    await this.requireRoot();
    const { files } = await this.revision(hash);
    const message = await this.text([
      "log",
      "-1",
      "--no-show-signature",
      "--no-notes",
      "--format=format:%B",
      hash,
      "--"
    ]);
    return { hash, files, message };
  }
  // A preview can outlive a save or replacement made in another editor.
  private async worktreeKey(row: GitFile) {
    if (row.code === "D") return "D";
    const file = await lstat(path.join(this.root, row.file), { bigint: true });
    return [row.code, file.dev, file.ino, file.mode, file.size, file.mtimeNs, file.ctimeNs].join(":");
  }
  private async disk(file: string) {
    let target = this.root;
    for (const part of file.split("/")) {
      target = path.join(target, part);
      const stat = await lstat(target);
      if (stat.isSymbolicLink()) throw new Error("Symlink");
    }
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error("Not a file");
      if (stat.size > maxText) throw new RangeError();
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }
  async compare(hash: string | null, area: GitArea, file: string): Promise<GitComparison> {
    if (!validFile(file) || (hash === null ? !["staged", "working"].includes(area) : area !== "commit"))
      throw new Error("Invalid comparison");
    await this.requireRoot();
    // A preview needs the file pair only. Writes still check the full index and branch in change().
    const source =
      hash === null ? { files: workingFiles(await this.status()).files, parent: "HEAD" } : await this.revision(hash);
    const row = source.files.find((r) => r.file === file && r.area === area);
    if (!row) throw new Error("File list changed");
    return this.readComparison(hash, source.parent, row);
  }
  private async readComparison(hash: string | null, parent: string, row: GitFile): Promise<GitComparison> {
    const { area, file } = row;
    if (row.code === "U") {
      const preview = await this.liveConflict(file).catch(() => null);
      return preview ? { kind: "conflict", text: preview.text, worktreeKey: preview.key } : { kind: "conflict" };
    }
    const worktreeKey = area === "working" ? await this.worktreeKey(row) : undefined;
    const blob = (tree: string, name: string) => this.git(["cat-file", "blob", tree + ":" + name], maxText);
    try {
      const [a, b] = await Promise.all([
        row.code === "A" ? null : blob(area === "working" ? "" : parent, row.previous ?? file),
        row.code === "D" ? null : area === "working" ? this.disk(file) : blob(hash ?? "", file)
      ]);
      if (a?.includes(0) || b?.includes(0)) return { kind: "binary", worktreeKey };
      return {
        kind: "text",
        worktreeKey,
        before: a === null ? null : utf8.decode(a),
        after: b === null ? null : utf8.decode(b)
      };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (e instanceof RangeError || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
        return { kind: "large", worktreeKey };
      return { kind: e instanceof TypeError ? "binary" : "unsupported", worktreeKey };
    }
  }
  private async liveConflict(file: string) {
    if (!validFile(file)) throw Error("Invalid file");
    const { identity } = inspectTarget(this.root, file);
    const stages = fields(await this.git(["ls-files", "-u", "-z", "--", file]));
    if (
      !stages.every((s) => /^100(644|755) [a-f0-9]+ [123]\t/.test(s)) ||
      ![2, 3].every((stage) => stages.some((s) => s.endsWith(" " + stage + "\t" + file)))
    )
      throw Error("Unsupported conflict");
    const text = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(await this.disk(file));
    if (text.includes("\0") || !conflictBlocks(text).length) throw Error("Unsupported conflict");
    const key = createHash("sha256")
      .update(JSON.stringify([identity, stages, text]))
      .digest("hex");
    return { text, key, identity, stages };
  }
  private async resolveConflict(file: string, expected: string, next: string) {
    const { text, identity, stages } = await this.liveConflict(file);
    if (text.replaceAll("\r\n", "\n") !== expected.replaceAll("\r\n", "\n") || Buffer.byteLength(next) > maxText)
      throw Error("Conflict changed");
    const result = text.includes("\r\n") ? next.replace(/\r?\n/g, "\r\n") : next;
    const verify = () => {
      if (!this.valid() || inspectTarget(this.root, file).identity !== identity) throw Error("File changed");
    };
    verify();
    await writeExistingFile(path.join(this.root, file), result, text, verify);
    const current = fields(await this.git(["ls-files", "-u", "-z", "--", file]));
    if (JSON.stringify(stages) !== JSON.stringify(current) || !(await this.disk(file)).equals(Buffer.from(result)))
      throw Error("File changed");
    await this.git(["add", "--", file]);
  }
  private async restorePlan(request: GitRestoreRequest): Promise<RestorePlan> {
    const { hash, file, side, chunk } = request;
    if (
      !validFile(file) ||
      (side !== "before" && side !== "after") ||
      (chunk !== undefined &&
        (!chunk || side !== "before" || !Number.isSafeInteger(chunk.fromA) || !Number.isSafeInteger(chunk.fromB)))
    )
      throw new Error("Invalid restore request");
    await this.requireRoot();
    const { files, parent } = await this.revision(hash);
    const row = files.find((r) => r.file === file);
    if (!row) throw new Error("Not changed in this commit");
    if ((side === "before" && row.code === "A") || (side === "after" && row.code === "D"))
      return { status: "unavailable" };
    const [view, meta] = await Promise.all([
      this.readComparison(hash, parent, row),
      this.text([
        "ls-tree",
        "-z",
        side === "before" ? parent : hash,
        "--",
        side === "before" ? (row.previous ?? file) : file
      ])
    ]);
    if (view.kind !== "text" || !/^100(644|755) blob /.test(meta)) return { status: "unavailable" };
    const target = inspectTarget(this.root, file);
    const current = target.exists ? utf8.decode(await this.disk(file)) : null;
    if (current?.includes("\0")) return { status: "unavailable" };
    const [head, state, index] = await Promise.all([
      this.head(),
      this.changes(),
      this.text(["ls-files", "--stage", "-z", "--", file])
    ]);
    if (
      head !== request.head ||
      state.stagedKey !== request.stagedKey ||
      inspectTarget(this.root, file).identity !== target.identity
    )
      throw new Error("Repository changed");
    if (state.merging || state.blocked) return { status: "unavailable" };
    // Never overwrite a new file that happens to occupy a historical path, even if ignored.
    if (current !== null && !/^100(644|755) [a-f0-9]+ 0\t/.test(index)) return { status: "unstaged" };
    let dirty = current !== null && state.files.some((f) => f.area === "working" && f.file === file);
    if (!dirty && !chunk && current !== null) {
      // Status alone may hide edits due to an index flag or a clean filter.
      const baseline = utf8.decode(await this.git(["cat-file", "blob", ":" + file], maxText));
      dirty = current.replaceAll("\r\n", "\n") !== baseline.replaceAll("\r\n", "\n");
    }
    return planRestore(
      this.root,
      request,
      view.before,
      view.after,
      current,
      target.identity,
      meta.startsWith("100755") ? 0o700 : 0o600,
      dirty
    );
  }
  async previewRestore(request: GitRestoreRequest): Promise<GitRestorePreview> {
    const plan = await this.restorePlan(request);
    if (plan.status !== "ready") return plan;
    return { status: "ready", key: plan.key, create: plan.current === null };
  }
  async change(action: GitAction) {
    if (action.type === "restore") {
      const plan = await this.restorePlan(action);
      if (plan.status !== "ready" || action.key !== plan.key) throw new Error("Restore preview changed");
      await applyRestore(this.root, action.file, plan, this.valid);
      return;
    }
    if (action.type === "init") {
      if ((await this.location()) !== "uninitialized") throw new Error("Already a repository");
      await this.git(["init", "--quiet"]);
      return;
    }
    await this.requireRoot();
    const [head, { stagedKey, files, blocked, merging }] = await Promise.all([this.head(), this.changes()]);
    if (action.head !== head || action.stagedKey !== stagedKey) throw new Error("Index changed");
    if (action.type === "resolve") {
      const live = await this.liveConflict(action.file);
      if (live.key !== action.worktreeKey || !Array.isArray(action.choices)) throw Error("Conflict changed");
      await this.resolveConflict(action.file, live.text, resolveBlocks(live.text, action.choices));
      return;
    }
    if (action.type === "commit") {
      if (
        blocked ||
        merging !== !!action.merging ||
        (!merging && !files.some((r) => r.area === "staged")) ||
        typeof action.message !== "string" ||
        !action.message.trim() ||
        action.message.length > 5000 ||
        action.message.includes("\0")
      )
        throw new Error("Cannot commit");
      await this.git(["commit", "-m", action.message.trim()]);
      return;
    }
    if (!["stage", "unstage"].includes(action.type)) throw new Error("Unknown action");
    const stage = action.type === "stage";
    const item = files.find((row) => row.file === action.file && row.area === (stage ? "working" : "staged"));
    if (merging || !item || item.code === "U") throw new Error("File changed");
    const paths = item.code === "R" && item.previous ? [item.previous, item.file] : [item.file];
    if (stage) {
      if (action.worktreeKey !== (await this.worktreeKey(item))) throw new Error("Working file changed");
      // If a directory replaced the deleted file, don't recursively add its contents.
      await this.git(["add", ...(item.code === "D" ? ["--update"] : []), "--", ...paths]);
    } else if (head) await this.git(["restore", "--staged", "--", ...paths]);
    else await this.git(["rm", "--cached", "--", ...paths]);
  }
}
