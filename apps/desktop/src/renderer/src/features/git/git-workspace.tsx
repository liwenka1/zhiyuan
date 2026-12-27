import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, GitBranch, Minus, Plus, RefreshCw } from "lucide-react";
import type { GitAction, GitCommitDetails, GitComparison, GitFile, GitState } from "@shared/git";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { flushAllDebouncedSaves, useNoteStore, useWorkspaceStore } from "@/stores";
import { isEditableFile } from "@shared/workspace-files";
import { joinWorkspacePath } from "@/lib/workspace-paths";
import { CommitComparison } from "./commit-comparison";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { Comparison } from "../versions/comparison";
import { RecordSummary } from "../versions/record-summary";
import { activeClass, ChangeFile, rowClass, VersionColumns } from "../versions/columns";

const keyOf = (row: GitFile) => row.area + ":" + row.file;
const emptyClass = "text-muted-foreground px-2 py-3 text-xs leading-relaxed";
const noFiles: GitFile[] = [];

export function GitWorkspace({ active, onBack }: { active: boolean; onBack: () => void }) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "git" });
  const [snapshot, setSnapshot] = useState<GitState>();
  const [hash, setHash] = useState<string | null>(null);
  const [entry, setEntry] = useState<GitCommitDetails>();
  const [composerOpen, setComposerOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(true);
  const historyList = useRef<HTMLDivElement>(null);
  const cancelRestore = useRef<HTMLButtonElement>(null);
  const scrollPosition = useRef(0);
  const [key, setKey] = useState("");
  const [comparison, setComparison] = useState<{ file: GitFile; diff: GitComparison }>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadedHead = useRef<string | null>(null);
  const refreshId = useRef<symbol | null>(null);
  const repo = snapshot?.kind === "repository" ? snapshot : undefined;
  const working = hash === null;
  const commit = hash ? repo?.commits.find((c) => c.hash === hash) : undefined;
  const files = working ? (repo?.files ?? noFiles) : entry?.hash === hash ? entry.files : noFiles;
  const selected = files.find((file) => keyOf(file) === key) ?? files[0];
  const view = selected && comparison?.file === selected ? comparison.diff : undefined;
  const staged = repo?.files.filter((r) => r.area === "staged").length ?? 0;
  const count = new Set(repo?.files.map((r) => r.file)).size;

  useLayoutEffect(() => {
    if (active && historyOpen && historyList.current) historyList.current.scrollTop = scrollPosition.current;
  }, [active, historyOpen]);

  const refresh = useCallback(async (initial = false) => {
    const request = Symbol();
    refreshId.current = request;
    setBusy(true);
    setError("");
    try {
      await flushAllDebouncedSaves(useNoteStore.getState);
      if (request !== refreshId.current) return;
      const state = unwrapIpcResult(await window.api.git.state());
      if (request !== refreshId.current) return;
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
        if (initial && !state.files.length) return state.commits[0]?.hash ?? null;
        return sameHead || state.commits.some((c) => c.hash === previous) ? previous : null;
      });
    } catch {
      if (request === refreshId.current) {
        loadedHead.current = null;
        setSnapshot(undefined);
        setError("loadError");
      }
    } finally {
      if (request === refreshId.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh(loadedHead.current === null);
    return () => {
      refreshId.current = null;
    };
  }, [active, refresh]);
  useEffect(() => {
    if (!active) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || busy) return;
      if (cancelRestore.current) cancelRestore.current.click();
      else onBack();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active, onBack, busy]);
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
  useEffect(() => {
    if (!active || !selected || comparison?.file === selected) return;
    let alive = true;
    window.api.git
      .compare(hash, selected.area, selected.file)
      .then(unwrapIpcResult)
      .then((diff) => {
        if (alive) setComparison({ file: selected, diff });
      })
      .catch(() => {
        if (alive) setError("changed");
      });
    return () => {
      alive = false;
    };
  }, [active, hash, selected, comparison?.file]);
  if (!active) return null;
  async function loadMore() {
    if (loadingMore || !repo) return;
    setLoadingMore(true);
    try {
      const log = unwrapIpcResult(await window.api.git.log(repo.head, repo.commits.length));
      setSnapshot((s) => (s === repo ? { ...repo, commits: [...repo.commits, ...log.commits], more: log.more } : s));
    } catch {
      setError("changed");
    } finally {
      setLoadingMore(false);
    }
  }
  function choose(next: string | null) {
    if (hash === next) return;
    setHash(next);
    setKey("");
    setError("");
    setComparison(undefined);
  }
  async function apply(action: GitAction) {
    if (busy) return false;
    const { workspacePath, revision } = useWorkspaceStore.getState();
    const target =
      action.type === "restore" && workspacePath
        ? { workspacePath, path: joinWorkspacePath(workspacePath, action.file) }
        : undefined;
    const release = beginFileOperation(target);
    if (!release) {
      setError("changed");
      return false;
    }
    setBusy(true);
    setError("");
    try {
      await flushAllDebouncedSaves(useNoteStore.getState);
      if (useWorkspaceStore.getState().revision !== revision) return false;
      unwrapIpcResult(await window.api.git.change(action));
      if (useWorkspaceStore.getState().revision !== revision) return false;
      if (action.type === "restore" && target && isEditableFile(action.file)) {
        await useNoteStore.getState().handleFileAddedEvent(action.file, target.path);
      }
      if (action.type === "commit") {
        setMessage("");
        choose(null);
        scrollPosition.current = 0;
        if (historyList.current) historyList.current.scrollTop = 0;
      }
      if (action.type === "stage" || action.type === "unstage")
        setKey((action.type === "stage" ? "staged:" : "working:") + action.file);
      await refresh(action.type === "commit");
      return true;
    } catch {
      setError(action.type === "commit" ? "commitError" : "changed");
      return false;
    } finally {
      release();
      setBusy(false);
    }
  }
  const timeline = repo && (
    <>
      <section className="border-divider shrink-0 border-b p-2 pt-0 @max-[124px]/left:px-1">
        <div className="hover:bg-muted has-aria-current:bg-primary/10 has-aria-current:text-primary flex items-center rounded-md text-[13px] @max-[124px]/left:text-xs">
          <button
            type="button"
            data-git-composer-toggle
            aria-expanded={composerOpen}
            aria-label={t("placeholder")}
            className="grid h-8 w-6 shrink-0 place-items-center rounded-sm @max-[124px]/left:w-5"
            onClick={() => setComposerOpen(!composerOpen)}
          >
            <ChevronRight className={cn("size-3.5", composerOpen && "rotate-90")} />
          </button>
          <button
            type="button"
            data-git-working
            disabled={busy}
            aria-current={working}
            aria-label={t("changes") + " (" + count + ")"}
            className="flex min-h-8 min-w-0 flex-1 items-center justify-between gap-1 rounded-sm pr-2 text-left font-medium @max-[124px]/left:pr-1"
            onClick={() => choose(null)}
          >
            <span className="truncate @max-[184px]/left:hidden">{t("changes")}</span>
            <span className="hidden truncate @max-[184px]/left:block">{t("shortChanges")}</span>
            <span className="shrink-0 text-xs tabular-nums">{count}</span>
          </button>
        </div>
        <div hidden={!composerOpen} data-git-composer className="mt-2 flex flex-col gap-2">
          {repo.blocked && <p className="text-destructive text-xs wrap-anywhere">{t("blocked")}</p>}
          <textarea
            data-git-message
            rows={1}
            maxLength={5000}
            className="border-border bg-background focus-visible:border-ring placeholder:text-muted-foreground [field-sizing:content] max-h-[min(24vh,10rem)] min-h-9 w-full resize-none overflow-y-auto rounded-md border px-2 py-1.5 text-[13px] leading-5 wrap-anywhere outline-none"
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t("placeholder")}
            aria-label={t("placeholder")}
          />
          <Button
            size="sm"
            className="min-w-0 @max-[132px]/left:px-1 @max-[132px]/left:text-xs"
            data-git-save
            disabled={!staged || !message.trim() || busy || repo.blocked}
            onClick={() => void apply({ type: "commit", message, head: repo.head, stagedKey: repo.stagedKey })}
          >
            <Check className="@max-[132px]/left:hidden" />
            <span className="truncate">{t("commit", { count: staged })}</span>
          </Button>
        </div>
      </section>
      <button
        type="button"
        data-git-history-toggle
        aria-expanded={historyOpen}
        aria-label={t("history")}
        className="hover:bg-muted mx-2 my-1 flex h-8 shrink-0 items-center rounded-md text-left text-[13px] font-medium @max-[124px]/left:mx-1 @max-[124px]/left:text-xs"
        onClick={() => setHistoryOpen(!historyOpen)}
      >
        <span className="grid w-6 shrink-0 place-items-center @max-[124px]/left:w-5">
          <ChevronRight className={cn("size-3.5", historyOpen && "rotate-90")} />
        </span>
        <span className="truncate @max-[152px]/left:hidden">{t("history")}</span>
        <span className="hidden truncate @max-[152px]/left:block">{t("shortHistory")}</span>
      </button>
      <div
        data-git-history
        ref={historyList}
        hidden={!historyOpen}
        onScroll={(e) => {
          scrollPosition.current = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 @max-[124px]/left:px-1"
      >
        {repo.commits.map((c) => (
          <button
            type="button"
            className={rowClass}
            data-git-commit={c.hash}
            disabled={busy}
            aria-current={c.hash === hash}
            key={c.hash}
            onClick={() => choose(c.hash)}
          >
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 font-medium wrap-anywhere" dir="auto">
                {c.subject || c.hash.slice(0, 8)}
              </span>
              <span className="text-muted-foreground mt-1 flex items-center gap-1.5 text-xs">
                <span className="truncate">{c.author}</span>
                <span className="shrink-0">
                  {new Date(c.time).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" })}
                </span>
              </span>
            </span>
          </button>
        ))}
        {!repo.commits.length && <p className={emptyClass}>{t("noHistory")}</p>}
        {repo.more && (
          <Button
            data-git-more
            size="sm"
            variant="ghost"
            disabled={loadingMore || busy}
            onClick={() => void loadMore()}
          >
            {t("more")}
          </Button>
        )}
      </div>
    </>
  );
  const groups = working ? (["staged", "working"] as const) : (["commit"] as const);
  const changed = groups.map((area) => {
    const rows = files.filter((f) => f.area === area);
    if (!rows.length) return null;
    return (
      <section key={area} className="mb-3" data-git-group={area}>
        {area !== "commit" && (
          <h3 className={cn(activeClass, "flex items-center justify-between")}>
            <span>{t(area)}</span>
            <span>{rows.length}</span>
          </h3>
        )}
        {rows.map((row) => (
          <button
            type="button"
            key={keyOf(row)}
            data-git-file={row.file}
            data-change={row.code}
            disabled={busy}
            aria-current={selected === row}
            className={rowClass}
            onClick={() => {
              setKey(keyOf(row));
              setError("");
            }}
          >
            <ChangeFile file={row.file} code={row.code} />
          </button>
        ))}
      </section>
    );
  });
  const statusText = error
    ? ""
    : busy
      ? "loading"
      : !working && entry?.hash !== hash
        ? "loading"
        : working
          ? "clean"
          : "emptyCommit";
  const left = selected?.area === "working" ? t("index") : selected?.area === "staged" ? t("previous") : t("before");
  const right = selected?.area === "working" ? t("disk") : selected?.area === "staged" ? t("index") : t("after");
  return (
    <VersionColumns
      kind="git"
      title="Git"
      action={
        <IconButton aria-label={t("refresh")} data-git-refresh disabled={busy} onClick={() => void refresh()}>
          <RefreshCw className={busy ? "animate-spin" : undefined} />
        </IconButton>
      }
      timeline={timeline}
      record={
        commit &&
        entry?.hash === hash && (
          <RecordSummary
            key={commit.hash}
            text={entry.message || commit.subject || commit.hash.slice(0, 8)}
            detail={commit.author + " · " + new Date(commit.time).toLocaleString(i18n.language)}
          />
        )
      }
      filesTitle={
        <>
          <span className="shrink-0">{t("commitFiles")}</span>
          {repo && (
            <span className="text-muted-foreground ml-auto flex min-w-0 items-center gap-1 text-xs font-normal">
              <GitBranch className="size-3.5 shrink-0" />
              <span data-git-branch className="truncate">
                {repo.branch}
              </span>
            </span>
          )}
        </>
      }
      files={
        repo && (
          <>
            {changed}
            {!files.length && statusText && <p className={emptyClass}>{t(statusText)}</p>}
          </>
        )
      }
    >
      {error && (
        <p role="alert" className="bg-destructive/5 text-destructive px-4 py-2 text-xs">
          {t(error)}
        </p>
      )}
      {repo ? (
        <article className="flex min-h-0 min-w-0 flex-1 flex-col" data-git-detail={selected?.file}>
          {selected ? (
            <>
              <header className="border-divider flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 font-medium wrap-anywhere select-text" dir="auto">
                    {selected.file}
                  </h3>
                  {selected.previous && (
                    <p className="text-muted-foreground truncate text-xs">{t("from", { file: selected.previous })}</p>
                  )}
                </div>
                {working && selected.code !== "U" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !view}
                    data-git-stage={selected.area}
                    onClick={() =>
                      void apply({
                        type: selected.area === "staged" ? "unstage" : "stage",
                        file: selected.file,
                        worktreeKey: view?.worktreeKey,
                        head: repo.head,
                        stagedKey: repo.stagedKey
                      })
                    }
                  >
                    {selected.area === "staged" ? <Minus /> : <Plus />}
                    {t(selected.area === "staged" ? "unstage" : "stage")}
                  </Button>
                )}
                {hash && <code className="text-muted-foreground text-xs select-text">{hash.slice(0, 8)}</code>}
              </header>
              {view?.kind === "text" && hash ? (
                <CommitComparison
                  key={hash + keyOf(selected) + repo.head + repo.stagedKey}
                  hash={hash}
                  file={selected.file}
                  repo={repo}
                  diff={view}
                  busy={busy}
                  apply={apply}
                  cancelRef={cancelRestore}
                  showWorking={() => {
                    choose(null);
                    setKey("working:" + selected.file);
                  }}
                />
              ) : view?.kind === "text" ? (
                <Comparison
                  key={(hash ?? "") + keyOf(selected) + repo.stagedKey + (view.worktreeKey ?? "")}
                  before={view.before}
                  after={view.after}
                  left={left}
                  right={view.after === null ? t("deleted") : right}
                />
              ) : (
                <div data-git-preview={view?.kind} className="text-muted-foreground m-auto max-w-md p-6 text-center">
                  {!view && error ? null : t(view?.kind ?? "loading")}
                </div>
              )}
            </>
          ) : (
            <div className="text-muted-foreground m-auto flex flex-col items-center gap-3 p-6 text-center">
              <GitBranch className="size-7" />
              {statusText && t(statusText)}
            </div>
          )}
        </article>
      ) : (
        <div
          data-git-state={snapshot?.kind}
          className="m-auto flex max-w-sm flex-col items-center gap-4 p-6 text-center"
        >
          <GitBranch className="text-muted-foreground size-8" />
          <p className="text-muted-foreground leading-6">{snapshot ? t(snapshot.kind) : busy ? t("loading") : ""}</p>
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
