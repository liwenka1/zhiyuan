import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { GitPullPlan, LocalRepository } from "@shared/git";
import { useWorkspaceStore, useNoteStore, useFolderStore, flushAllDebouncedSaves } from "@/stores";
import { captureNoteLoadSnapshot, scanNoteWorkspace } from "@/stores/note-store/loaders";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { useGitActivity } from "./git-activity";

async function reloadFiles(root: string, revision: number) {
  const before = captureNoteLoadSnapshot(useNoteStore.getState);
  const data = await scanNoteWorkspace(root, useNoteStore.getState);
  if (useWorkspaceStore.getState().revision !== revision) return;
  if (!data) throw Error("Scan failed");
  useFolderStore.getState().setFolders(data.folders);
  await useNoteStore.getState().loadFromFileSystem(data, root, before);
}

export function usePull(
  repo: LocalRepository | undefined,
  refresh: (initial?: boolean) => Promise<void>,
  showWorking: () => void
) {
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const git = useGitActivity();
  const [pulling, setPulling] = useState(false);
  const [review, setReview] = useState(false);
  const [selected, select] = useState("");
  const [notice, setNotice] = useState("");
  const [mergeMessage, setMergeMessage] = useState("");
  function cancel() {
    git.save(undefined);
    setReview(false);
    select("");
    setNotice("");
  }
  async function pull(confirmed?: GitPullPlan) {
    if (!repo || pulling || git.restoring) return;
    const { workspacePath, revision } = useWorkspaceStore.getState();
    if (!workspacePath) return;
    const current = () => useWorkspaceStore.getState().revision === revision;
    toast.dismiss("pull-result");
    setNotice("");
    setPulling(true);
    let release: (() => void) | null = null;
    try {
      await flushAllDebouncedSaves(useNoteStore.getState);
      if (!current()) return;
      const plan = confirmed ?? unwrapIpcResult(await window.api.git.previewPull(repo.head, repo.branch));
      if (!current()) return;
      if (plan.status !== "ready") {
        if (plan.status === "current") toast.success(t("current"), { id: "pull-result" });
        else setNotice(plan.status);
        return;
      }
      if (!confirmed && plan.ahead) {
        git.save({ plan, drafts: new Map() });
        select(plan.conflicts[0]?.file ?? "");
        setReview(true);
        return;
      }
      // A slow fetch should not block the editor. Lock only for the final
      // recheck and local update, including refreshing open tabs and baselines.
      release = beginFileOperation({ workspacePath, path: workspacePath, includeDescendants: true });
      if (!release) {
        setNotice("dirty");
        return;
      }
      await flushAllDebouncedSaves(useNoteStore.getState);
      if (!current()) return;
      const result = unwrapIpcResult(
        await window.api.git.pull({
          head: plan.head,
          branch: plan.branch,
          key: plan.key,
          resolutions: plan.conflicts.map(({ file }) => {
            const draft = git.pending?.drafts.get(file);
            if (!draft?.done || draft.choices.includes(null)) throw Error("Incomplete resolution");
            return { file, choices: draft.choices as string[] };
          })
        })
      );
      if (!current()) return;
      if (result === "pulled" || result === "merged" || result === "interrupted") {
        if (result === "merged") setMergeMessage(t("mergeMessage", { upstream: plan.upstream, branch: plan.branch }));
        try {
          await reloadFiles(workspacePath, revision);
        } catch {
          toast.warning(t("refreshFailed"));
        }
        if (!current()) return;
        cancel();
        if (result !== "pulled") showWorking();
        if (result === "interrupted") setNotice(result);
        else toast.success(t(result), { id: "pull-result" });
      } else setNotice(result);
    } catch {
      if (current()) setNotice("failed");
    } finally {
      release?.();
      if (current()) {
        git.refresh();
        await refresh();
      }
      setPulling(false);
    }
  }
  return {
    pull,
    pulling,
    review: review && !!git.pending,
    setReview,
    selected,
    select,
    notice,
    setNotice,
    cancel,
    mergeMessage,
    setMergeMessage
  };
}
