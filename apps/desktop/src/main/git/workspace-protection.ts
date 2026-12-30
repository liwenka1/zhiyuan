import { lstatSync, realpathSync, watch, type FSWatcher, type Stats } from "node:fs";
import path from "node:path";
import type { PrivateGitInfo } from "@shared/git";
import { WorkspaceGit } from "./repository";

const outside: PrivateGitInfo = { state: "outside", exists: false, ignored: false };
const failed: PrivateGitInfo = { state: "error", exists: true, ignored: false };

// The ordinary workspace watcher deliberately ignores dot directories. Watch only
// their creation at the root, without subscribing to Git objects or private files.
export function watchProtection(
  root: string,
  valid: () => boolean,
  enabled: () => boolean,
  notify: (result: PrivateGitInfo) => void
) {
  let closed = false;
  let revision = 0;
  let watcher: FSWatcher | undefined;
  let pending: Promise<PrivateGitInfo> | undefined;
  let latest = outside;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let original: Stats | undefined;
  const current = () => {
    if (closed || !valid()) return false;
    const now = lstatSync(root);
    original ??= now;
    if (
      !now.isDirectory() ||
      now.dev !== original.dev ||
      now.ino !== original.ino ||
      realpathSync.native(root) !== root
    )
      throw new Error("Workspace changed");
    return true;
  };

  function check() {
    if (pending) return pending;
    const attempt = revision;
    const inspect = async () => {
      if (!current()) return outside;
      const present = lstatSync(path.join(root, ".zhiyuan"), { throwIfNoEntry: false });
      // A deleted directory can still have files in the index.
      if (!present && !lstatSync(path.join(root, ".git"), { throwIfNoEntry: false })) return outside;
      const repo = new WorkspaceGit(root, () => attempt === revision && current());
      const automatic = enabled();
      const result = await repo.privacy(automatic);
      return automatic || result.state === "tracked" ? result : outside;
    };
    pending = inspect()
      .catch(() => failed)
      .then((result): PrivateGitInfo | Promise<PrivateGitInfo> => {
        if (closed) return outside;
        // A queued filesystem event can supersede the initial read during startup.
        // Callers of that read should see the replacement result, never a spurious all-clear.
        if (attempt !== revision) return pending ?? latest;
        pending = undefined;
        latest = result;
        return result;
      });
    return pending;
  }

  // Invalidate in-flight Git probes when a preference or repository changes.
  async function refresh() {
    clearTimeout(timer);
    const attempt = ++revision;
    pending = undefined;
    const result = await check();
    if (!closed && attempt === revision) notify(result);
    return result;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 140);
  }
  try {
    watcher = watch(root, { persistent: false }, (event, name) => {
      if (event === "rename" && name === ".zhiyuan") void refresh();
      else if (!name || name === ".gitignore" || (event === "rename" && name === ".git")) schedule();
    });
    watcher.on("error", () => watcher?.close());
  } catch {
    // Queries from the workspace UI and explicit initialization still check the rule.
  }
  void refresh();
  return {
    check,
    refresh,
    stop() {
      closed = true;
      revision++;
      clearTimeout(timer);
      watcher?.close();
    }
  };
}
