import path from "node:path";
import chokidar from "chokidar";

// Follow index changes, ref renames and first pushes without watching object data or logs.
function isReference(relative: string) {
  if (relative.endsWith(".lock")) return false;
  return (
    /^(?:HEAD|MERGE_HEAD|index|config|config\.worktree|packed-refs|reftable(?:\/tables\.list)?)?$/.test(relative) ||
    /^refs(?:\/(?:heads|remotes)(?:\/.*)?)?$/.test(relative)
  );
}

export function watchReferences(directories: string[], notify: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const schedule = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(notify, 180);
  };
  const watcher = chokidar.watch(directories, {
    ignored: (file) => !directories.some((dir) => isReference(path.relative(dir, file).split(path.sep).join("/"))),
    ignoreInitial: true,
    followSymlinks: false,
    persistent: false
  });
  // Recheck once after subscription to cover changes between the initial read and watcher setup.
  watcher.once("ready", schedule).on("all", schedule).on("error", schedule);
  return () => {
    closed = true;
    clearTimeout(timer);
    void watcher.close().catch(() => {});
  };
}
