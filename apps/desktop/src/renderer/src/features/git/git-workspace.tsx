import { WorkspacePrivacy } from "./workspace-privacy";
import { ItemMenu } from "@/components/app/item-menu";
import { CommitItems, GitFileItems } from "./row-menu";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  CloudCheck,
  CloudDownload,
  CloudUpload,
  LoaderCircle,
  GitMerge,
  X,
  FileDiff,
  GitBranch,
  Minus,
  PencilLine,
  Plus,
  RefreshCw
} from "lucide-react";
import type {
  GitComparison,
  GitAction,
  GitCommitDetails,
  GitFile,
  GitPushRequest,
  GitState,
  GitSync
} from "@shared/git";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { flushAllDebouncedSaves, useNoteStore, useWorkspaceStore } from "@/stores";
import { isEditableFile } from "@shared/workspace-files";
import { joinWorkspacePath } from "@/lib/workspace-paths";
import { CommitComparison } from "./commit-comparison";
import { PushButton } from "./push-button";
import { useGitActivity, type Resolution } from "./git-activity";
import { ConflictEditor, MergeFiles, MergeReview } from "./conflict-editor";
import { usePull } from "./use-pull";
import { useGitComparison } from "./use-git-comparison";
import { DelayedProgress } from "@/components/ui/delayed-progress";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { Comparison } from "../versions/comparison";
import { PreviewPane, RetainedContent } from "../versions/preview-pane";
import { ChangeHeading, RecordSummary } from "../versions/record-summary";
import { rowClass, VersionColumns } from "../versions/columns";
import { ChangeList, changeKey as keyOf } from "./change-list";

const emptyClass = "text-muted-foreground px-2 py-3 text-xs leading-relaxed";
const noFiles: GitFile[] = [];
const sectionToggle =
  "hover:bg-muted focus-visible:ring-ring/50 flex h-8 min-w-0 shrink-0 items-center rounded-md pr-2 text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset @max-[124px]/left:pr-1 @max-[124px]/left:text-xs";

function BranchStatus({ branch, sync }: { branch: string; sync: GitSync }) {
  const { t } = useTranslation("editor", { keyPrefix: "git.sync" });
  const ahead = sync.state === "tracked" ? sync.outgoing.length : 0;
  const behind = sync.state === "tracked" ? sync.behind : 0;
  const label =
    sync.state !== "tracked"
      ? t(sync.state)
      : ahead && behind
        ? `↑ ${ahead}  ↓ ${behind}`
        : ahead
          ? t("ahead", { count: ahead })
          : behind
            ? t("behind", { count: behind })
            : t("synced");
  const hint =
    sync.state === "tracked"
      ? t("hint", { remote: sync.remote, ahead, behind })
      : sync.state === "unknown"
        ? t("unavailable")
        : label;
  return (
    <span
      className="text-muted-foreground ml-auto flex min-w-0 flex-col items-end gap-0.5 text-xs font-normal"
      title={branch + "\n" + hint}
    >
      <span className="flex max-w-full items-center gap-1">
        <GitBranch className="size-3.5 shrink-0" />
        <span data-git-branch className="truncate">
          {branch}
        </span>
      </span>
      <span
        data-git-sync={sync.state}
        role="status"
        aria-label={hint}
        className={cn("max-w-full truncate text-[11px] tabular-nums", ahead > 0 && "text-primary font-medium")}
      >
        {label}
      </span>
    </span>
  );
}

function CommitPushStatus({ pending }: { pending: boolean }) {
  const { t } = useTranslation("editor", { keyPrefix: "git.sync" });
  const label = t(pending ? "pending" : "pushed");
  return (
    <span
      role="img"
      data-git-push={pending ? "pending" : "pushed"}
      aria-label={label}
      title={label}
      className="ml-auto shrink-0"
    >
      {pending ? <CloudUpload className="text-primary size-3.5" /> : <CloudCheck className="size-3.5" />}
    </span>
  );
}

export function GitWorkspace({ active, onBack }: { active: boolean; onBack: () => void }) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "git" });
  const [snapshot, setSnapshot] = useState<GitState>();
  const [hash, setHash] = useState<string | null>(null);
  const [entry, setEntry] = useState<GitCommitDetails>();
  const [composerOpen, setComposerOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(true);
  const historyList = useRef<HTMLDivElement>(null);
  const fileList = useRef<HTMLDivElement>(null);
  const cancelRestore = useRef<HTMLButtonElement>(null);
  const scrollPosition = useRef(0);
  const [key, setKey] = useState("");
  const [restoreRequest, setRestoreRequest] = useState<{ row: GitFile; side: "before" | "after" }>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const git = useGitActivity();
  const [liveDrafts, setLiveDrafts] = useState(new Map<string, Resolution>());
  const [loadingMore, setLoadingMore] = useState(false);
  const loadedHead = useRef<string | null>(null);
  const refreshId = useRef<symbol | null>(null);
  const [refChange, setRefChange] = useState(0);
  const checkedChange = useRef(0);
  const repo = snapshot?.kind === "repository" ? snapshot : undefined;
  const sync = repo?.sync;
  const canTransfer = !!repo?.head && !repo.merging && !repo.blocked && !git.pending && sync?.state !== "detached";
  const showPush = canTransfer && (sync?.state !== "tracked" || sync.outgoing.length > 0);
  const showPull = canTransfer && sync?.state !== "untracked";
  // The remote can advance without HEAD changing. Re-evaluate all retained log pages.
  const outgoing = useMemo(() => (sync?.state === "tracked" ? new Set(sync.outgoing) : undefined), [sync]);
  const working = hash === null;
  const commit = hash ? repo?.commits.find((c) => c.hash === hash) : undefined;
  const files = working ? (repo?.files ?? noFiles) : entry?.hash === hash ? entry.files : noFiles;
  const selected = files.find((file) => keyOf(file) === key) ?? files[0];
  const staged = repo?.files.filter((r) => r.area === "staged").length ?? 0;
  const count = new Set(repo?.files.map((r) => r.file)).size;

  useLayoutEffect(() => {
    if (active && historyOpen && historyList.current) historyList.current.scrollTop = scrollPosition.current;
  }, [active, historyOpen]);

  const acceptState = useCallback((state: GitState, initial = false) => {
    const sameHead = state.kind === "repository" && loadedHead.current === state.head;
    loadedHead.current = state.kind === "repository" ? state.head : null;
    // Refresh the working tree without dropping older commit pages on a round trip.
    setSnapshot((prior) =>
      sameHead && prior?.kind === "repository" && prior.commits.length > state.commits.length
        ? { ...state, commits: prior.commits, more: prior.more }
        : state
    );
    setHash((previous) => {
      if (state.kind !== "repository") return null;
      if (initial && !state.files.length && !state.merging) return state.commits[0]?.hash ?? null;
      return sameHead || state.commits.some((c) => c.hash === previous) ? previous : null;
    });
  }, []);
  const refresh = useCallback(
    async (initial = false) => {
      const request = Symbol();
      refreshId.current = request;
      setLoading(true);
      setError("");
      try {
        await flushAllDebouncedSaves(useNoteStore.getState);
        if (request !== refreshId.current) return;
        const state = unwrapIpcResult(await window.api.git.state());
        if (request !== refreshId.current) return;
        acceptState(state, initial);
      } catch {
        if (request === refreshId.current) {
          loadedHead.current = null;
          setSnapshot(undefined);
          setError("loadError");
        }
      } finally {
        if (request === refreshId.current) setLoading(false);
      }
    },
    [acceptState]
  );
  useEffect(() => {
    if (!active) return;
    void refresh(loadedHead.current === null);
    return () => {
      refreshId.current = null;
    };
  }, [active, refresh]);
  const pull = usePull(repo, refresh, () => {
    setHash(null);
    setKey("");
    setComposerOpen(true);
  });
  const busy = loading || pushing || pull.pulling;
  const reviewing = !!repo && pull.review;
  const { view, pending, failed } = useGitComparison({
    row: active && !reviewing ? selected : undefined,
    hash,
    status: git.status
  });
  const waitingForEntry = !reviewing && !!hash && entry?.hash !== hash && !error;
  const pendingKey = git.pending?.plan.key;
  const lastTarget = useRef<typeof git.target>(undefined);
  const { setReview, select } = pull;
  const plan = git.pending?.plan;
  const mergeFile = plan?.files.some((f) => f.file === pull.selected)
    ? pull.selected
    : (plan?.conflicts[0]?.file ?? plan?.files[0]?.file ?? "");
  useEffect(() => {
    if (pendingKey) setReview(true);
  }, [pendingKey, setReview]);
  useEffect(() => {
    if (!git.target || lastTarget.current === git.target) return;
    lastTarget.current = git.target;
    const file = git.target.file;
    if (pendingKey) {
      select(file);
      setReview(true);
    } else {
      setHash(null);
      setKey("working:" + file);
    }
  }, [git.target, pendingKey, select, setReview]);
  useEffect(() => {
    if (git.references) setRefChange((version) => version + 1);
  }, [git.references]);
  const latestStatus = useRef(git.status);
  useEffect(() => {
    // A working-tree update can arrive while the previous list is still loading.
    // Consume it only when we can act on it, including initialization in a terminal.
    if (!active || busy || latestStatus.current === git.status) return;
    latestStatus.current = git.status;
    if (!repo || !git.status) {
      if (!!repo !== !!git.status) void refresh();
      return;
    }
    if (repo.stagedKey !== git.status.stagedKey || JSON.stringify(repo.files) !== JSON.stringify(git.status.files)) {
      void refresh();
    }
  }, [git.status, active, repo, busy, refresh]);
  useEffect(() => {
    // Defer during writes and paging. A tracking update never disables the editor,
    // flushes a draft or replaces the selected file and its diff.
    if (!active || !repo || busy || loadingMore || checkedChange.current === refChange) return;
    let alive = true;
    const request = refreshId.current;
    window.api.git
      .refreshRefs(repo.head, repo.branch)
      .then((result) => {
        if (!alive || refreshId.current !== request) return;
        checkedChange.current = refChange;
        if (!result.ok) return;
        const state = result.value;
        if (state.kind === "sync") {
          setSnapshot((current) =>
            current?.kind === "repository" && current.head === repo.head && current.branch === repo.branch
              ? { ...current, sync: state.sync }
              : current
          );
        } else {
          acceptState(state);
        }
      })
      .catch(() => {
        // Keep the last successful view on an interrupted IPC call. Focus also rechecks refs.
      });
    return () => {
      alive = false;
    };
  }, [active, repo, busy, loadingMore, refChange, acceptState]);
  useEffect(() => {
    if (!active) return;
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        (e.target instanceof Element && !!e.target.closest("[data-slot=context-menu-content]")) ||
        e.isComposing ||
        e.defaultPrevented ||
        loading ||
        document.querySelector("[data-git-push-panel]")
      )
        return;
      if (cancelRestore.current && !cancelRestore.current.closest("[inert]")) cancelRestore.current.click();
      else onBack();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active, onBack, loading]);
  useEffect(() => {
    if (!active || !hash || entry?.hash === hash) return;
    let alive = true;
    window.api.git
      .commitDetails(hash)
      .then(unwrapIpcResult)
      .then((details) => {
        if (alive) setEntry(details);
      })
      .catch(() => {
        if (alive) setError("loadError");
      });
    return () => {
      alive = false;
    };
  }, [active, hash, entry?.hash, repo?.files]);
  if (!active) return null;
  async function loadMore() {
    if (loadingMore || !repo) return;
    setLoadingMore(true);
    try {
      const log = unwrapIpcResult(await window.api.git.log(repo.head, repo.commits.length));
      setSnapshot((s) =>
        s?.kind === "repository" && s.commits === repo.commits
          ? { ...s, commits: [...s.commits, ...log.commits], more: log.more }
          : s
      );
    } catch {
      setError("changed");
    } finally {
      setLoadingMore(false);
    }
  }
  function selectFile(row: GitFile, side?: "before" | "after") {
    setRestoreRequest(side ? { row, side } : undefined);
    setKey(keyOf(row));
    setError("");
  }
  function stageFile(row: GitFile, comparison: GitComparison) {
    if (!repo || busy || git.pending || repo.merging || row.code === "U" || row.area === "commit") return;
    void apply({
      type: row.area === "staged" ? "unstage" : "stage",
      file: row.file,
      worktreeKey: comparison.worktreeKey,
      head: repo.head,
      stagedKey: repo.stagedKey
    });
  }
  function choose(next: string | null) {
    setRestoreRequest(undefined);
    pull.setReview(false);
    if (hash === next) return;
    setHash(next);
    setKey("");
    setError("");
  }
  async function apply(action: GitAction) {
    if (busy || git.pending) return false;
    const { workspacePath, revision } = useWorkspaceStore.getState();
    const target =
      (action.type === "restore" || action.type === "resolve") && workspacePath
        ? { workspacePath, path: joinWorkspacePath(workspacePath, action.file) }
        : undefined;
    const release = beginFileOperation(target);
    if (!release) {
      setError("changed");
      return false;
    }
    setLoading(true);
    setError("");
    try {
      await flushAllDebouncedSaves(useNoteStore.getState);
      if (useWorkspaceStore.getState().revision !== revision) return false;
      unwrapIpcResult(await window.api.git.change(action));
      if (useWorkspaceStore.getState().revision !== revision) return false;
      if ((action.type === "restore" || action.type === "resolve") && target && isEditableFile(action.file)) {
        await useNoteStore.getState().handleFileAddedEvent(action.file, target.path);
      }
      if (action.type === "commit") {
        if (action.merging) pull.setMergeMessage("");
        else setMessage("");
        choose(null);
        scrollPosition.current = 0;
        if (historyList.current) historyList.current.scrollTop = 0;
      }
      if (action.type === "stage" || action.type === "unstage")
        setKey(
          selected && keyOf(selected) !== (action.type === "stage" ? "working:" : "staged:") + action.file
            ? keyOf(selected)
            : (action.type === "stage" ? "staged:" : "working:") + action.file
        );
      await refresh(action.type === "commit");
      git.refresh();
      return true;
    } catch {
      setError(action.type === "commit" ? "commitError" : "changed");
      return false;
    } finally {
      release();
      setLoading(false);
    }
  }
  async function push(request: GitPushRequest, target: string) {
    if (busy) return;
    const { revision } = useWorkspaceStore.getState();
    setPushing(true);
    try {
      const result = unwrapIpcResult(await window.api.git.push(request));
      if (useWorkspaceStore.getState().revision !== revision) return;
      if (result === "pushed") toast.success(t("push.pushed", { target }));
      else if (result === "trackingFailed") toast.warning(t("push.trackingFailed", { target }));
      else if (result === "outdated") pull.setNotice("outdated");
      else toast.error(t(`push.${result}`));
    } catch {
      if (useWorkspaceStore.getState().revision === revision) toast.error(t("push.failed"));
    } finally {
      setPushing(false);
      setRefChange((version) => version + 1);
    }
  }
  const draft = repo?.merging ? pull.mergeMessage : message;
  const canCommit = !!repo && !busy && !git.pending && !repo.blocked && (repo.merging || staged > 0) && !!draft.trim();
  const conflicts = repo?.files.filter((row) => row.code === "U") ?? [];
  const timeline = repo && (
    <>
      {git.pending && (
        <button
          data-git-merge
          data-version-row
          type="button"
          className={cn(rowClass, "mx-1.5 w-auto shrink-0")}
          aria-current={reviewing}
          onClick={() => pull.setReview(true)}
          title={t("pull.merge")}
        >
          <GitMerge className="size-4 shrink-0 text-orange-600 @max-[134px]/left:hidden" />
          <span className="truncate">{t("pull.merge")}</span>
        </button>
      )}
      <section className="border-divider shrink-0 border-b px-2 pb-1 @max-[124px]/left:px-1">
        <button
          type="button"
          data-version-row
          data-git-working
          disabled={loading}
          aria-current={!reviewing && working}
          aria-label={t("changes") + " (" + count + ")"}
          className="hover:bg-muted aria-current:bg-selection aria-current:text-primary focus-visible:ring-ring/50 mb-1 flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset @max-[144px]/left:gap-0.5 @max-[144px]/left:px-1 @max-[144px]/left:text-xs"
          onClick={() => choose(null)}
        >
          <FileDiff className="size-3.5 shrink-0 @max-[144px]/left:hidden" />
          <span className="truncate @max-[190px]/left:hidden">{t("changes")}</span>
          <span className="hidden truncate @max-[190px]/left:block">{t("shortChanges")}</span>
          <span className="bg-foreground/5 ml-auto min-w-4 shrink-0 rounded px-1 text-center text-[11px] leading-4 tabular-nums @max-[144px]/left:bg-transparent @max-[144px]/left:px-0">
            {count}
          </span>
        </button>
        <button
          type="button"
          data-git-composer-toggle
          aria-expanded={composerOpen}
          aria-controls="git-composer"
          className={cn(sectionToggle, "w-full")}
          onClick={() => setComposerOpen(!composerOpen)}
        >
          <span className="grid w-6 shrink-0 place-items-center @max-[124px]/left:w-4">
            <ChevronRight className={cn("size-3.5", composerOpen && "rotate-90")} />
          </span>
          <span className="truncate">{t("messageLabel")}</span>
          {!composerOpen && draft.trim() && (
            <PencilLine
              role="img"
              aria-hidden={false}
              aria-label={t("draft")}
              className="text-primary ml-auto size-3.5 shrink-0 @max-[124px]/left:size-3"
              data-git-draft
            />
          )}
        </button>
        <div id="git-composer" hidden={!composerOpen} data-git-composer className="mt-1 mb-1 flex flex-col gap-2">
          {repo.blocked && (
            <p className="text-destructive text-xs wrap-anywhere">
              {conflicts.length ? t("pull.conflictCount", { count: conflicts.length }) : t("blocked")}
            </p>
          )}
          {repo.merging && !repo.blocked && (
            <p data-merge-staged className="text-primary text-xs wrap-anywhere">
              {t("pull.staged")}
            </p>
          )}
          <textarea
            data-git-message
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || cancelRestore.current) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
            }}
            rows={1}
            maxLength={5000}
            className="border-border bg-background focus-visible:border-ring placeholder:text-muted-foreground [field-sizing:content] max-h-[min(24vh,10rem)] min-h-9 w-full resize-none overflow-y-auto rounded-md border px-2 py-1.5 text-[13px] leading-5 wrap-anywhere outline-none"
            value={draft}
            disabled={loading}
            onChange={(e) => (repo.merging ? pull.setMergeMessage(e.target.value) : setMessage(e.target.value))}
            placeholder={t("placeholder")}
            aria-label={t("messageLabel")}
          />
          <Button
            size="sm"
            className="disabled:text-muted-foreground min-w-0 disabled:opacity-100 @max-[132px]/left:px-1 @max-[132px]/left:text-xs"
            data-git-save
            variant={canCommit ? "default" : "secondary"}
            disabled={!canCommit}
            onClick={() =>
              void apply({
                type: "commit",
                message: draft,
                merging: repo.merging,
                head: repo.head,
                stagedKey: repo.stagedKey
              })
            }
          >
            {staged > 0 && <Check className="@max-[132px]/left:hidden" />}
            <span className="truncate">
              {repo.merging
                ? t("pull.finish")
                : staged
                  ? t("commit", { count: staged })
                  : t(count ? "stageFirst" : "compose")}
            </span>
          </Button>
        </div>
      </section>
      <button
        type="button"
        data-git-history-toggle
        aria-expanded={historyOpen}
        aria-label={t("history")}
        aria-controls="git-history"
        className={cn(sectionToggle, "mx-2 my-1 @max-[124px]/left:mx-1")}
        onClick={() => setHistoryOpen(!historyOpen)}
      >
        <span className="grid w-6 shrink-0 place-items-center @max-[124px]/left:w-4">
          <ChevronRight className={cn("size-3.5", historyOpen && "rotate-90")} />
        </span>
        <span className="truncate @max-[152px]/left:hidden">{t("history")}</span>
        <span className="hidden truncate @max-[152px]/left:block">{t("shortHistory")}</span>
      </button>
      <div
        id="git-history"
        data-git-history
        ref={historyList}
        hidden={!historyOpen}
        onScroll={(e) => {
          scrollPosition.current = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 @max-[124px]/left:px-1"
      >
        {repo.commits.map((c) => (
          <ItemMenu key={c.hash} items={<CommitItems hash={c.hash} select={() => choose(c.hash)} />}>
            <button
              type="button"
              className={rowClass}
              data-version-row
              data-git-commit={c.hash}
              disabled={loading}
              aria-current={!reviewing && c.hash === hash}
              onClick={() => choose(c.hash)}
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium wrap-anywhere" dir="auto">
                  {c.subject || c.hash.slice(0, 8)}
                </span>
                <span
                  title={c.author}
                  className="text-muted-foreground mt-1 flex items-center gap-1.5 text-xs @max-[124px]/left:gap-1"
                >
                  <span className={cn("truncate", outgoing && "@max-[124px]/left:sr-only")}>{c.author}</span>
                  <span className="shrink-0">
                    {new Date(c.time).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" })}
                  </span>
                  {outgoing && <CommitPushStatus pending={outgoing.has(c.hash)} />}
                </span>
              </span>
            </button>
          </ItemMenu>
        ))}
        {!repo.commits.length && <p className={emptyClass}>{t("noHistory")}</p>}
        {repo.more && (
          <Button
            data-git-more
            size="sm"
            variant="ghost"
            disabled={loadingMore || loading}
            onClick={() => void loadMore()}
          >
            {t("more")}
          </Button>
        )}
      </div>
    </>
  );
  const statusText = working ? (repo?.merging ? "pull.staged" : "clean") : "emptyCommit";
  const left = selected?.area === "working" ? t("index") : selected?.area === "staged" ? t("previous") : t("before");
  const right = selected?.area === "working" ? t("disk") : selected?.area === "staged" ? t("index") : t("after");
  const revision = hash && (
    <span className="text-muted-foreground flex shrink-0 items-center gap-2 text-xs">
      {outgoing && (
        <span data-git-push-label className={outgoing.has(hash) ? "text-primary" : undefined}>
          {t(outgoing.has(hash) ? "sync.pending" : "sync.pushed")}
        </span>
      )}
      <code className="select-text">{hash.slice(0, 8)}</code>
    </span>
  );
  return (
    <VersionColumns
      kind="git"
      title="Git"
      action={
        <IconButton aria-label={t("refresh")} data-git-refresh disabled={busy} onClick={() => void refresh()}>
          <RefreshCw className={loading ? "animate-spin" : undefined} />
        </IconButton>
      }
      timeline={timeline}
      record={
        <RetainedContent pending={waitingForEntry}>
          {!reviewing && commit && entry?.hash === hash && (
            <RecordSummary
              key={commit.hash}
              text={entry.message || commit.subject || commit.hash.slice(0, 8)}
              detail={commit.author + " · " + new Date(commit.time).toLocaleString(i18n.language)}
            />
          )}
        </RetainedContent>
      }
      filesTitle={
        <span className="@container/changes flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 @max-[248px]/changes:hidden">{t("commitFiles")}</span>
          <span
            className={cn(
              "hidden shrink-0 @max-[248px]/changes:block",
              showPull && showPush && "@max-[202px]/changes:!hidden"
            )}
          >
            {t("shortFiles")}
          </span>
          {repo && <BranchStatus branch={repo.branch} sync={repo.sync} />}
          {(showPull || showPush) && (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1",
                showPull &&
                  showPush &&
                  "@max-[284px]/changes:[&_button]:size-6 @max-[284px]/changes:[&_button]:px-0 @max-[284px]/changes:[&_button>span]:hidden"
              )}
            >
              {showPull && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={busy || git.restoring}
                  title={t("pull.action")}
                  aria-label={t("pull.action")}
                  data-git-pull
                  className="text-primary bg-primary/10 hover:bg-primary/15 hover:text-primary @max-[210px]/changes:size-6 @max-[210px]/changes:px-0"
                  onClick={() => void pull.pull()}
                >
                  {pull.pulling ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="size-3.5" />
                  )}
                  <span className="@max-[210px]/changes:hidden">{t("pull.action")}</span>
                </Button>
              )}
              {repo && showPush && (
                <PushButton key={repo.branch + repo.head} repo={repo} busy={busy} pushing={pushing} onPush={push} />
              )}
            </span>
          )}
        </span>
      }
      fileListRef={fileList}
      files={
        reviewing ? (
          <MergeFiles selected={mergeFile} select={pull.select} onOpened={onBack} />
        ) : (
          repo && (
            <RetainedContent pending={waitingForEntry}>
              <ChangeList
                files={files}
                selected={selected}
                viewport={fileList}
                loading={loading}
                select={selectFile}
                menu={(row) => (
                  <GitFileItems
                    row={row}
                    hash={hash}
                    status={git.status}
                    selected={row === selected}
                    current={view}
                    disabled={busy || !!git.pending || repo.merging}
                    blocked={repo.blocked}
                    select={(side) => selectFile(row, side)}
                    stage={(diff) => stageFile(row, diff)}
                    onOpened={onBack}
                  />
                )}
              />
            </RetainedContent>
          )
        )
      }
    >
      {active && repo && !hash && !reviewing && <WorkspacePrivacy where="git" index={repo.stagedKey} />}
      {!busy && git.suspended && (
        <div
          data-pull-suspended
          role="status"
          className="flex items-center gap-2 bg-orange-500/10 px-4 py-2 text-xs leading-relaxed text-orange-800 dark:text-orange-300"
        >
          <span className="flex-1">{t("pull.suspended")}</span>
          <Button size="xs" variant="ghost" onClick={pull.cancel}>
            {t("pull.discard")}
          </Button>
        </div>
      )}
      {pull.notice && (
        <div
          role="alert"
          data-pull-notice={pull.notice}
          className="flex items-center gap-2 bg-orange-500/10 px-4 py-2 text-xs leading-relaxed text-orange-800 dark:text-orange-300"
        >
          <span className="flex-1">{t("pull." + pull.notice)}</span>
          {pull.notice === "outdated" && showPull && (
            <Button size="xs" disabled={busy} onClick={() => void pull.pull()}>
              {t("pull.action")}
            </Button>
          )}
          <IconButton size="icon-xs" aria-label={t("pull.dismiss")} onClick={() => pull.setNotice("")}>
            <X />
          </IconButton>
        </div>
      )}
      {(error || failed) && (
        <p role="alert" className="bg-destructive/5 text-destructive px-4 py-2 text-xs">
          {t(error || "changed")}
        </p>
      )}
      {reviewing && git.pending ? (
        <MergeReview
          selected={mergeFile}
          select={pull.select}
          busy={busy}
          apply={() => void pull.pull(git.pending!.plan)}
          cancel={pull.cancel}
        />
      ) : repo ? (
        <PreviewPane pending={pending || waitingForEntry} data-git-detail={view && selected?.file}>
          {selected ? (
            <>
              <header className="border-divider flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
                <ChangeHeading
                  key={selected.file}
                  file={selected.file}
                  previous={selected.previous ? t("from", { file: selected.previous }) : undefined}
                />
                {working && selected.code !== "U" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !view || !!git.pending || repo.merging}
                    data-git-stage={selected.area}
                    onClick={() => view && stageFile(selected, view)}
                  >
                    {selected.area === "staged" ? <Minus /> : <Plus />}
                    {t(selected.area === "staged" ? "unstage" : "stage")}
                  </Button>
                )}
                {revision}
              </header>
              {view?.kind === "conflict" && view.text && view.worktreeKey ? (
                <ConflictEditor
                  key={view.worktreeKey}
                  text={view.text}
                  busy={busy}
                  draft={liveDrafts.get(view.worktreeKey)}
                  update={(value) => setLiveDrafts((prev) => new Map(prev).set(view.worktreeKey!, value))}
                  onResolve={(choices) =>
                    void apply({
                      type: "resolve",
                      head: repo.head,
                      stagedKey: repo.stagedKey,
                      file: selected.file,
                      worktreeKey: view.worktreeKey!,
                      choices
                    })
                  }
                />
              ) : view?.kind === "text" && hash ? (
                <CommitComparison
                  key={hash + keyOf(selected) + repo.head + repo.stagedKey}
                  hash={hash}
                  file={selected.file}
                  repo={repo}
                  diff={view}
                  busy={busy || !!git.pending || repo.merging || repo.blocked}
                  apply={apply}
                  cancelRef={cancelRestore}
                  requested={restoreRequest?.row === selected ? restoreRequest.side : undefined}
                  clearRequest={() => setRestoreRequest(undefined)}
                  showWorking={() => {
                    choose(null);
                    setKey("working:" + selected.file);
                  }}
                />
              ) : view?.kind === "text" ? (
                <Comparison
                  key={(hash ?? "") + keyOf(selected) + (view.worktreeKey ?? "")}
                  before={view.before}
                  after={view.after}
                  left={left}
                  right={view.after === null ? t("deleted") : right}
                />
              ) : view ? (
                <div data-git-preview={view.kind} className="text-muted-foreground m-auto max-w-md p-6 text-center">
                  {t(view.kind)}
                </div>
              ) : null}
            </>
          ) : !error ? (
            <div className="text-muted-foreground m-auto flex flex-col items-center gap-3 p-6 text-center">
              {statusText === "clean" ? <CheckCircle2 className="size-7" /> : <GitBranch className="size-7" />}
              {t(statusText)}
              {statusText === "emptyCommit" && revision}
            </div>
          ) : null}
        </PreviewPane>
      ) : (
        <div
          data-git-state={snapshot?.kind}
          className="m-auto flex max-w-sm flex-col items-center gap-4 p-6 text-center"
        >
          {snapshot && <GitBranch className="text-muted-foreground size-8" />}
          {snapshot ? (
            <p className="text-muted-foreground leading-6">{t(snapshot.kind)}</p>
          ) : (
            loading && <DelayedProgress label={t("loading")} />
          )}
          {snapshot?.kind === "uninitialized" && (
            <Button data-git-init size="sm" disabled={busy} onClick={() => void apply({ type: "init" })}>
              {t("init")}
            </Button>
          )}
        </div>
      )}
    </VersionColumns>
  );
}
