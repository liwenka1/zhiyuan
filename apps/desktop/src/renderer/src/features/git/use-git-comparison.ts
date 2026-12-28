import { useLayoutEffect, useRef, useState } from "react";
import type { GitComparison, GitFile, GitFileStatus, GitPullPlan } from "@shared/git";
import { unwrapIpcResult } from "@/lib/ipc-utils";

type Source = { row?: GitFile; hash?: string | null; status?: GitFileStatus; plan?: GitPullPlan };

// Each list snapshot owns distinct row objects, including staged/working pairs
// for the same path. Never reuse a path alone as the identity of a diff.
export function useGitComparison({ row, hash = null, status, plan }: Source) {
  const cache = useRef(new Map<GitFile, GitComparison>());
  const [result, setResult] = useState<{ row: GitFile; diff?: GitComparison }>();

  useLayoutEffect(() => {
    // A second edit can leave the status letter unchanged.
    for (const file of cache.current.keys()) {
      if (file.area !== "commit") cache.current.delete(file);
    }
  }, [status]);

  const liveStatus = row?.area === "working" ? status : undefined;
  useLayoutEffect(() => {
    if (!row) return;
    const previews = cache.current;
    const cached = previews.get(row);
    if (cached) {
      setResult({ row, diff: cached });
      // A worktree file can change outside the watcher's coverage. Verify its
      // current contents even on a cache hit. Staging also verifies worktreeKey.
      if (row.area !== "working") return;
    }
    let live = true;
    const request = plan
      ? window.api.git.comparePull(plan.head, plan.branch, plan.key, row.file)
      : window.api.git.compare(hash, row.area, row.file);
    request.then(unwrapIpcResult).then(
      (diff) => {
        if (!live) return;
        // Bound the retained text, including both sides. Keep conflict drafts separate.
        previews.delete(row);
        if (diff.kind === "text" && (diff.before?.length ?? 0) + (diff.after?.length ?? 0) <= 256 * 1024) {
          if (previews.size >= 12) previews.delete(previews.keys().next().value!);
          previews.set(row, diff);
        }
        setResult({ row, diff });
      },
      () => {
        if (live) {
          previews.delete(row);
          setResult({ row });
        }
      }
    );
    return () => {
      live = false;
    };
  }, [row, hash, plan, liveStatus]);

  const ready = !!row && result?.row === row;
  return { view: ready ? result.diff : undefined, pending: !!row && !ready, failed: ready && !result.diff };
}
