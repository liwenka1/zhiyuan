import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, GitBranch, GitCommitHorizontal, Minus, Plus, RefreshCw } from "lucide-react";
import type { GitAction, GitComparison, GitFile, GitState } from "@shared/git";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { flushAllDebouncedSaves, useNoteStore } from "@/stores";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { Comparison } from "../versions/comparison";
import { activeClass, ChangeFile, rowClass, VersionColumns } from "../versions/columns";

const keyOf = (row: GitFile) => row.area + ":" + row.file;
const emptyClass = "text-muted-foreground px-2 py-3 text-xs leading-relaxed";
const noFiles: GitFile[] = [];

export function GitWorkspace({ active, onBack }: { active: boolean; onBack: () => void }) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "git" });
  const [snapshot, setSnapshot] = useState<GitState>();
  const [hash, setHash] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ hash: string; files: GitFile[] }>();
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
  const files = working ? (repo?.files ?? noFiles) : entry?.hash === hash ? entry.files : noFiles;
  const selected = files.find((file) => keyOf(file) === key) ?? files[0];
  const view = selected && comparison?.file === selected ? comparison.diff : undefined;
  const staged = repo?.files.filter((r) => r.area === "staged").length ?? 0;
  const count = new Set(repo?.files.map((r) => r.file)).size;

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
      if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && !busy) onBack();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active, onBack, busy]);
  useEffect(() => {
    if (!active || !hash || entry?.hash === hash) return;
    let alive = true;
    window.api.git
      .files(hash)
      .then(unwrapIpcResult)
      .then((files) => {
        if (alive) setEntry({ hash, files });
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
    if (busy) return;
    const release = beginFileOperation();
    if (!release) return;
    setBusy(true);
    setError("");
    try {
      await flushAllDebouncedSaves(useNoteStore.getState);
      unwrapIpcResult(await window.api.git.change(action));
      if (action.type === "commit") setMessage("");
      if (action.type === "stage" || action.type === "unstage")
        setKey((action.type === "stage" ? "staged:" : "working:") + action.file);
      await refresh(action.type === "commit");
    } catch {
      setError(action.type === "commit" ? "commitError" : "changed");
    } finally {
      release();
      setBusy(false);
    }
  }
  const timeline = repo && (
    <>
      <div className="border-divider shrink-0 border-b px-2 pb-2">
        <button
          type="button"
          data-git-working
          className={rowClass}
          disabled={busy}
          aria-current={working}
          onClick={() => choose(null)}
        >
          <span className="min-w-0 flex-1 font-medium break-words">{t("changes")}</span>
          <span className="text-xs tabular-nums">{count}</span>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <h3 className={cn(activeClass, "flex items-center gap-1.5")}>
          <GitCommitHorizontal className="size-4 @max-[124px]/left:hidden" />
          {t("history")}
        </h3>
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
                  {new Date(c.time).toLocaleDateString(i18n.language, { month: "short", day: "numeric" })}
                </span>
              </span>
            </span>
          </button>
        ))}
        {!repo.commits.length && <p className={emptyClass}>{t("noHistory")}</p>}
        {repo.more && (
          <Button size="sm" variant="ghost" disabled={loadingMore || busy} onClick={() => void loadMore()}>
            {t("more")}
          </Button>
        )}
      </div>
      {working && (
        <div className="border-divider flex shrink-0 flex-col gap-2 border-t p-2">
          {repo.blocked && <p className="text-destructive text-xs">{t("blocked")}</p>}
          <textarea
            data-git-message
            rows={3}
            maxLength={5000}
            className="border-border bg-background focus-visible:border-ring placeholder:text-muted-foreground w-full resize-none rounded-md border px-2 py-2 text-sm outline-none"
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t("placeholder")}
            aria-label={t("placeholder")}
          />
          <Button
            size="sm"
            data-git-save
            disabled={!staged || !message.trim() || busy || repo.blocked}
            onClick={() => void apply({ type: "commit", message, head: repo.head, stagedKey: repo.stagedKey })}
          >
            <Check className="@max-[124px]/left:hidden" />
            {t("commit", { count: staged })}
          </Button>
        </div>
      )}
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
              {view?.kind === "text" ? (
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
