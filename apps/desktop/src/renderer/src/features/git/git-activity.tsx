import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { GitFileStatus, GitPullPlan } from "@shared/git";
import { conflictBlocks, resolveBlocks } from "@shared/git-conflicts";
import { GitMarksContext, decorations } from "./git-marks";
import { fileIpc, folderIpc } from "@/ipc";
import { useNoteStore } from "@/stores";
import { unwrapIpcResult } from "@/lib/ipc-utils";

export interface Resolution {
  choices: (string | null)[];
  done: boolean;
}
export interface PendingPull {
  plan: GitPullPlan;
  drafts: Map<string, Resolution>;
}

function useActivity(root: string, showGit: () => void) {
  const storageKey = "git:pending-pull:" + root;
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const [status, setStatus] = useState<GitFileStatus>();
  const tracking = !!status;
  const [revision, update] = useState(0);
  const [references, refreshRefs] = useState(0);
  const [preview, setPending] = useState<PendingPull>();
  // A terminal can switch branches even between branches at the same commit.
  // Suspend the draft without letting it decorate or block the other branch.
  const pending =
    status && !status.merging && preview?.plan.branch === status.branch && preview.plan.head === status.head
      ? preview
      : undefined;
  const suspended = !!(status && preview && !pending);
  const [target, setTarget] = useState<{ file: string }>();
  const refresh = useCallback(() => update((n) => n + 1), []);
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    let live = true;
    // Persist only the preview identity and explicit decisions, never a repository URL.
    // Resume rechecks the two tips locally. Opening a workspace must not fetch.
    async function resume() {
      try {
        const saved = localStorage.getItem(storageKey);
        if (!saved) return;
        const { head, branch, key, answers } = JSON.parse(saved);
        if (typeof key !== "string" || !key) return;
        const result = unwrapIpcResult(await window.api.git.previewPull(head, branch, key));
        if (!live) return;
        if (result.status === "ready" && result.key === key) {
          const drafts = new Map<string, Resolution>();
          for (const [path, value] of answers) {
            const conflict = result.conflicts.find((c) => c.file === path);
            if (
              conflict &&
              Array.isArray(value?.choices) &&
              value.choices.length === conflictBlocks(conflict.text).length &&
              value.choices.every((v: unknown) => v === null || typeof v === "string")
            ) {
              let done = value.done === true;
              if (done) {
                try {
                  resolveBlocks(conflict.text, value.choices);
                } catch {
                  done = false;
                }
              }
              drafts.set(path, { choices: value.choices, done });
            }
          }
          setPending({ plan: result, drafts });
        } else toast.warning(t("stale"));
      } catch {
        if (live) toast.warning(t("stale"));
      } finally {
        if (live) setRestoring(false);
      }
    }
    void resume();
    return () => {
      live = false;
    };
  }, [storageKey, t]);
  const save = useCallback(
    (next?: PendingPull) => {
      setPending(next);
      try {
        if (!next) localStorage.removeItem(storageKey);
        else {
          const { head, branch, key } = next.plan;
          localStorage.setItem(storageKey, JSON.stringify({ head, branch, key, answers: [...next.drafts] }));
        }
      } catch {
        toast.warning(t("notSaved"));
      }
    },
    [storageKey, t]
  );
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timeout);
      timeout = setTimeout(refresh, 220);
    };
    const refChanged = () => {
      refreshRefs((n) => n + 1);
      schedule();
    };
    const unsubscribe = [
      fileIpc.onAdded(schedule),
      fileIpc.onChanged(schedule),
      fileIpc.onDeleted(schedule),
      folderIpc.onAdded(schedule),
      folderIpc.onDeleted(schedule),
      // Hidden files bypass the note watcher. A new repository or a change to
      // its ignore rules can still affect every row in the working tree.
      window.api.git.onPrivacyChanged(schedule),
      useNoteStore.subscribe((cur, prev) => {
        if (cur.savingNoteIds.size < prev.savingNoteIds.size) schedule();
      }),
      ...(tracking ? [window.api.git.onRefsChanged(refChanged)] : [])
    ];
    window.addEventListener("focus", refChanged);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", refChanged);
      unsubscribe.forEach((fn) => fn());
    };
  }, [refresh, tracking]);
  useEffect(() => {
    let live = true;
    window.api.git
      .fileStatus()
      .then((result) => {
        if (live && result.ok) setStatus(result.value ?? undefined);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [revision]);
  const marks = useMemo(() => decorations(status?.files ?? [], pending), [status, pending]);
  const open = (file: string) => {
    setTarget({ file });
    showGit();
  };
  return { marks, status, refresh, references, pending, suspended, save, restoring, open, target };
}

const Activity = createContext<ReturnType<typeof useActivity> | null>(null);

export function GitActivity({ children, root, showGit }: { children: ReactNode; root: string; showGit: () => void }) {
  const activity = useActivity(root, showGit);
  return (
    <Activity.Provider value={activity}>
      <GitMarksContext.Provider value={activity.marks}>{children}</GitMarksContext.Provider>
    </Activity.Provider>
  );
}
export function useGitActivity() {
  const value = useContext(Activity);
  if (!value) throw Error("Missing workspace");
  return value;
}
