import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  writeSync
} from "node:fs";
import path from "node:path";

// Only operate on a regular, local .git directory. Linked worktrees and
// redirected Git dirs require a decision about the scope of the exclusion.
export function localExclude(root: string, append: boolean) {
  const git = path.join(root, ".git");
  const info = path.join(git, "info");
  const file = path.join(info, "exclude");
  if (
    !lstatSync(git).isDirectory() ||
    realpathSync(git) !== git ||
    lstatSync(path.join(git, "commondir"), { throwIfNoEntry: false })
  )
    return false;
  let parent = lstatSync(info, { throwIfNoEntry: false });
  if (!parent) {
    if (!append) return true;
    mkdirSync(info);
    parent = lstatSync(info);
  }
  if (!parent.isDirectory() || realpathSync(info) !== info) return false;
  const old = lstatSync(file, { throwIfNoEntry: false });
  if (old && (!old.isFile() || old.nlink !== 1 || old.size > 1024 * 1024)) return false;
  if (!append) return true;
  const fd = openSync(
    file,
    constants.O_RDWR |
      constants.O_APPEND |
      (constants.O_NOFOLLOW ?? 0) |
      (old ? 0 : constants.O_CREAT | constants.O_EXCL),
    0o600
  );
  try {
    const now = fstatSync(fd);
    if (
      !now.isFile() ||
      now.nlink !== 1 ||
      realpathSync(file) !== file ||
      (old && (now.dev !== old.dev || now.ino !== old.ino || now.size !== old.size))
    )
      return false;
    const original = Buffer.alloc(now.size);
    if (readSync(fd, original, 0, now.size, 0) !== now.size || original.includes(0)) return false;
    const lines = original.toString().split(/\r?\n/);
    if (
      lines.lastIndexOf("/.zhiyuan/") >= 0 &&
      !lines.slice(lines.lastIndexOf("/.zhiyuan/")).some((l) => l.startsWith("!"))
    )
      return true;
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    const rule = (now.size && original.at(-1) !== 10 ? eol : "") + "/.zhiyuan/" + eol;
    if (writeSync(fd, rule) !== rule.length) throw new Error("Incomplete exclusion");
    fsyncSync(fd);
    return true;
  } finally {
    closeSync(fd);
  }
}
