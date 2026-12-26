import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, TextQuote, History, Undo2, Check, Plus, ClipboardCopy, GitBranch } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  Decision,
  ReviewSession,
  ReviewPreview,
  Revision,
  RevisionInfo,
  RevisionRequest,
  Suggestion
} from "@shared/collaboration";
import { Button, IconButton } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { exportIpc } from "@/ipc";
import { cn } from "@/lib/utils";
import { Comparison } from "./comparison";

type Props = {
  session: ReviewSession | null;
  itemId: number;
  select: (id: number) => void;
  drafts: Record<number, { text: string; batch: string }>;
  updateDraft: (id: number, value: string | undefined, batch: string) => void;
  busy: boolean;
  onBack: () => void;
  onNew: () => void;
  decide: (p: Suggestion, d: Decision, replacement?: string, batch?: number[]) => void;
  restore: (request: RevisionRequest, file: string, done: () => void) => void;
  error: string;
  taskActions: ReactNode;
  description: string;
};
const rowClass =
  "hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] aria-current:bg-primary/10 aria-current:text-primary";
const activeClass = "text-muted-foreground mb-1 mt-4 px-2 text-xs font-medium first:mt-1";

export function ReviewWorkspace(props: Props) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "collaboration" });
  const { session, busy, decide, drafts, updateDraft, itemId, select, onBack, onNew, error, restore } = props;
  const [versions, setVersions] = useState<RevisionInfo[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [detail, setDetail] = useState<Revision>();
  const [query, setQuery] = useState("");
  const [more, setMore] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState<"after" | "before" | null>(null);
  const [chunk, setChunk] = useState<RevisionRequest["chunk"]>();
  const [loadError, setLoadError] = useState(false);
  const [preview, setPreview] = useState<{ key: string; view: ReviewPreview }>();
  const chosen = session?.proposals.find((p) => p.id === itemId) ?? session?.proposals[0];
  const proposals = session?.proposals.filter((p) => p.file === chosen?.file) ?? [];
  const active = proposals.find((p) => p.state === "pending") ?? proposals.find((p) => p.canUndo) ?? proposals.at(-1);
  const activeId = active?.id;
  const task = session?.task;
  const previewKey = proposals.map((p) => p.id + ":" + p.state).join(",");
  useEffect(() => {
    if (!task || !activeId) return;
    let alive = true;
    window.api.collaboration
      .preview(task, activeId)
      .then(unwrapIpcResult)
      .then((view) => {
        if (alive) setPreview({ key: previewKey, view });
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [activeId, task, previewKey]);
  const view = preview?.key === previewKey ? preview.view : undefined;
  const selected = current ?? (!session ? versions[0]?.id : undefined);
  const version = selected === detail?.id ? detail : undefined;
  const item = selected === undefined && view ? active : undefined;
  const selectedGroup = versions.find((r) => r.id === selected)?.groupId;
  const groups = useMemo(() => {
    const result = new Map<string, RevisionInfo[]>();
    for (const entry of versions) {
      if (entry.groupId === session?.groupId) continue;
      const changes = result.get(entry.groupId) ?? [];
      changes.push(entry);
      result.set(entry.groupId, changes);
    }
    return Array.from(result.values());
  }, [versions, session?.groupId]);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(
      () => {
        window.api.collaboration
          .history(undefined, query)
          .then(unwrapIpcResult)
          .then(({ items, next }) => {
            if (!alive) return;
            setVersions(items);
            setMore(next);
            setLoadError(false);
          })
          .catch(() => {
            if (alive) setLoadError(true);
          });
      },
      query ? 160 : 0
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session?.groupId, refresh, query]);
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    window.api.collaboration
      .revision(selected)
      .then(unwrapIpcResult)
      .then((row) => {
        if (alive) setDetail(row);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [selected, refresh, session]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !e.defaultPrevented && !e.isComposing) {
        if (confirm) setConfirm(null);
        else onBack();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onBack, busy, confirm]);
  async function loadMore() {
    try {
      if (!more) return;
      const page = unwrapIpcResult(await window.api.collaboration.history(more, query));
      setVersions((prev) => (prev === versions ? [...prev, ...page.items] : prev));
      setMore(page.next);
    } catch {
      setLoadError(true);
    }
  }
  const answer = item?.kind === "reply" || version?.action === "reply";
  const citations = proposals
    .flatMap((p) => p.citations)
    .filter(
      (c, i, items) => items.findIndex((x) => x.file === c.file && x.line === c.line && x.version === c.version) === i
    );
  const file = item?.file || version?.file || "";
  const before = item ? (view?.before ?? null) : (version?.before ?? null);
  const after = item ? (view?.after ?? null) : (version?.after ?? null);
  const editable = item?.state === "pending";
  const draft = item ? drafts[item.id] : undefined;
  const edited = draft?.text;
  const batch = view?.pending.join(",") ?? "";
  const newer = !!draft && draft.batch !== batch;
  const isCurrent = !!version && version.head === version.id;
  const files = useMemo(() => {
    type Result = { id: number; file: string; live: boolean; added: boolean; deleted: boolean; state: string };
    const rows = new Map<string, Result[]>();
    const add = (r: Result) => rows.set(r.file, [...(rows.get(r.file) ?? []), r]);
    if (selectedGroup) {
      for (const r of versions)
        if (r.groupId === selectedGroup)
          add({ id: r.id, file: r.file, live: false, added: r.added, deleted: r.removed, state: r.action });
    } else
      for (const p of session?.proposals ?? [])
        add({
          id: p.id,
          file: p.file,
          live: true,
          added: p.original === null,
          deleted: p.original === null && p.state === "undone",
          state: p.state
        });
    return Array.from(rows.values());
  }, [session, selectedGroup, versions]);
  const resultName = answer
    ? t("reply")
    : after === null
      ? t("removed")
      : editable
        ? before === null
          ? t("draft")
          : t("after")
        : item?.state === "rejected" || item?.state === "undone"
          ? t(item.state)
          : t("saved");
  const changeVersion = (id: number) => {
    select(itemId);
    setCurrent(id);
    setConfirm(null);
    setLoadError(false);
  };
  const returnToTask = (id: number) => {
    setCurrent(null);
    select(id);
    setConfirm(null);
  };
  return (
    <main
      data-collaboration-panel
      data-review-workspace
      className="bg-background text-foreground flex h-full min-h-0 flex-col text-sm"
    >
      <header className="border-divider flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Button size="sm" variant="ghost" data-close-review onClick={onBack} disabled={busy}>
          <ArrowLeft />
          {t("return")}
        </Button>
        <h2 className="min-w-0 flex-1 truncate px-1 font-medium">{t("workspaceTitle")}</h2>
        {session ? (
          props.taskActions
        ) : (
          <Button size="sm" data-new-task onClick={onNew} disabled={busy}>
            <Plus />
            {t("newTask")}
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          className="bg-sidebar border-divider flex w-[clamp(154px,16vw,244px)] shrink-0 flex-col border-r"
          data-task-list
        >
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {session && (
              <>
                <h3 className={activeClass}>{t("currentTask")}</h3>
                <button type="button" className={rowClass} aria-current={!selected} onClick={() => returnToTask(0)}>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-3 font-medium break-words">
                      {props.description || session.target || t("title")}
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {t("active", {
                        scope: t(session.scope),
                        count: session.count,
                        time: new Date(session.expires).toLocaleTimeString(i18n.language, {
                          hour: "2-digit",
                          minute: "2-digit"
                        })
                      })}
                    </span>
                    {session.referenceCount > 0 && (
                      <span className="text-muted-foreground block text-xs">
                        {t("readOnlyCount", { count: session.referenceCount })}
                      </span>
                    )}
                  </span>
                </button>
              </>
            )}
            <h3 className={cn(activeClass, "flex items-center gap-1.5")}>
              <History className="size-3.5" />
              {t("history")}
            </h3>
            {(versions.length > 0 || query) && (
              <input
                type="search"
                maxLength={3000}
                placeholder={t("filterHistory")}
                aria-label={t("filterHistory")}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCurrent(null);
                  setConfirm(null);
                }}
                className="border-border bg-background placeholder:text-muted-foreground focus-visible:border-ring mb-2 h-8 w-full rounded-md border px-2 text-xs outline-none"
              />
            )}
            {groups.map((rows) => {
              const group = rows[0];
              const files = new Set(rows.filter((row) => row.file).map((row) => row.file)).size;
              return (
                <button
                  key={group.groupId}
                  data-history-task={group.groupId}
                  type="button"
                  className={rowClass}
                  aria-current={selectedGroup === group.groupId}
                  onClick={() => changeVersion(group.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-medium break-words">
                      {group.goal ||
                        (group.action === "undo" || group.action === "restore"
                          ? t("version." + group.action) + " · " + group.file
                          : group.reason || group.file || t("reply"))}
                    </span>
                    <span className="text-muted-foreground mt-0.5 block truncate text-xs">
                      {new Date(group.created).toLocaleDateString(i18n.language, { month: "short", day: "numeric" })} ·{" "}
                      {t("changes", { count: files })}
                    </span>
                  </span>
                </button>
              );
            })}
            {!groups.length && (
              <div className="text-muted-foreground px-2 py-3 text-xs">{t(query ? "noMatches" : "emptyHistory")}</div>
            )}
            {more && (
              <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
                {t("showMore")}
              </Button>
            )}
          </div>
        </aside>
        <aside
          data-review-list
          className="border-divider bg-background flex w-[clamp(162px,17vw,264px)] shrink-0 flex-col overflow-y-auto border-r p-2"
        >
          <h3 className={activeClass}>{t("results")}</h3>
          {files.map((changes) => {
            const row = changes[0];
            const marker = !row.file ? "" : row.deleted ? "D" : changes.some((x) => x.added) ? "A" : "M";
            const parts = row.file.split("/");
            const name = parts.pop();
            return (
              <button
                type="button"
                key={row.file}
                className={rowClass}
                aria-current={(item || version) && row.file === file ? true : undefined}
                data-proposal={row.live ? row.id : undefined}
                data-revision={!row.live ? row.id : undefined}
                data-state={row.state}
                data-change={marker}
                onClick={() => (row.live ? returnToTask(row.id) : changeVersion(row.id))}
              >
                {marker ? (
                  <span
                    aria-label={t("badge." + marker)}
                    className={cn(
                      "w-4 text-center font-mono text-xs font-semibold",
                      marker === "A"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : marker === "D"
                          ? "text-destructive"
                          : "text-amber-600 dark:text-amber-400"
                    )}
                  >
                    {marker}
                  </span>
                ) : (
                  <TextQuote className="size-4 shrink-0" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" dir="auto">
                    {name || t("reply")}
                  </span>
                  {parts.length > 0 && (
                    <span className="text-muted-foreground block truncate text-xs">{parts.join("/")}</span>
                  )}
                </span>

                {changes.some((x) => x.state === "pending") && <span className="bg-primary size-1.5 rounded-full" />}
              </button>
            );
          })}
          {!files.length && <p className="text-muted-foreground px-2 py-4 text-xs">{t("noChanges")}</p>}
        </aside>
        <article className="flex min-w-0 flex-1 flex-col" data-result={item?.id} data-history-detail={version?.id}>
          {(error || loadError) && (
            <p role="alert" className="bg-destructive/5 text-destructive px-4 py-2 text-xs">
              {error || t("historyError")}
            </p>
          )}
          {item || version ? (
            <>
              <header className="border-divider flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-medium" dir="auto">
                    {file || t("reply")}
                  </h3>
                  <p className="text-muted-foreground truncate text-xs">
                    {item?.reason || version?.reason || version?.goal}
                  </p>
                </div>
                {item && view?.conflict && <span className="text-destructive text-xs">{t("overlap")}</span>}
                {item && <span className="text-muted-foreground text-xs">{t(item.state)}</span>}
                {version && (
                  <span className="text-muted-foreground text-xs">
                    {new Date(version.created).toLocaleString(i18n.language)}
                  </span>
                )}
                {answer && (
                  <IconButton
                    aria-label={t("copyResult")}
                    onClick={() =>
                      void exportIpc
                        .copyTextToClipboard(after ?? "")
                        .then(() => toast.success(t("copied")))
                        .catch(() => toast.error(t("copyError")))
                    }
                  >
                    <ClipboardCopy />
                  </IconButton>
                )}
              </header>
              <Comparison
                key={item ? "p" + item.id + item.state + batch + proposals.length + String(newer) : "r" + version?.id}
                before={before}
                after={after}
                onRestore={
                  version && version.before !== null && version.after !== null
                    ? (position) => {
                        setChunk(position);
                        setConfirm("before");
                      }
                    : undefined
                }
                answer={answer}
                left={item?.source?.file}
                right={resultName}
                editable={editable && !view?.conflict && !newer}
                initial={edited}
                onChange={(text) => {
                  if (item) updateDraft(item.id, text === after ? undefined : text, batch);
                }}
              />
              <footer className="border-divider flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
                {item && citations.length > 0 && (
                  <details className="text-muted-foreground mr-auto min-w-0 text-xs open:w-full">
                    <summary className="hover:text-foreground cursor-pointer">
                      {t("sources", { count: citations.length })}
                    </summary>
                    <div className="max-h-32 overflow-y-auto">
                      {citations.map((c, i) => (
                        <div key={i} className="my-2 break-words select-text">
                          {t("source", { file: c.file, version: c.version, line: c.line })}
                          <p className="text-foreground mt-1">{c.excerpt}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                {item && newer && (
                  <>
                    <span role="alert" className="text-muted-foreground text-xs">
                      {t("newEdits")}
                    </span>
                    <Button
                      data-refresh-suggestions
                      size="sm"
                      variant="outline"
                      onClick={() => updateDraft(item.id, undefined, batch)}
                    >
                      {t("refreshEdits")}
                    </Button>
                  </>
                )}
                {item && editable && !newer && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      data-decision="reject"
                      disabled={busy}
                      onClick={() => decide(item, "reject", undefined, view?.pending)}
                    >
                      {t("reject")}
                    </Button>
                    <Button
                      size="sm"
                      data-decision="accept"
                      disabled={
                        busy ||
                        view?.conflict ||
                        edited === before ||
                        (item.original === null && edited !== undefined && !edited.trim())
                      }
                      onClick={() => decide(item, "accept", edited, view?.pending)}
                    >
                      <Check />
                      {t(item.original === null ? "create" : "accept")}
                    </Button>
                  </>
                )}
                {item?.canUndo && !editable && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-decision="undo"
                    disabled={busy}
                    onClick={() => decide(item, "undo")}
                  >
                    <Undo2 />
                    {t(item.original === null ? "undoDraft" : "undo")}
                  </Button>
                )}
                {version && (
                  <>
                    <details className="text-muted-foreground mr-auto min-w-0 text-xs open:w-full">
                      <summary className="cursor-pointer">{t("taskSources", { count: version.sourceCount })}</summary>
                      <div className="max-h-28 overflow-y-auto py-2 select-text">
                        {version.sources.map((s) => (
                          <div key={s} className="break-words">
                            {s}
                          </div>
                        ))}
                      </div>
                    </details>
                    {!answer &&
                      (confirm ? (
                        <>
                          <span className="text-muted-foreground text-xs">
                            {t(chunk ? "restoreChunk" : version[confirm] === null ? "trashWarning" : "restoreWarning")}
                          </span>
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(null)}>
                            {t("cancel")}
                          </Button>
                          <Button
                            data-confirm-restore
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              restore(
                                { id: version.id, head: version.head, side: confirm, chunk },
                                version.file,
                                () => {
                                  setConfirm(null);
                                  setCurrent(null);
                                  setDetail(undefined);
                                  setQuery("");
                                  setRefresh((x) => x + 1);
                                }
                              )
                            }
                          >
                            {t("confirmRestore")}
                          </Button>
                        </>
                      ) : (
                        <>
                          {Boolean(isCurrent || version.before !== null) && (
                            <Button
                              data-restore-before
                              size="sm"
                              disabled={busy}
                              variant="outline"
                              onClick={() => {
                                setChunk(undefined);
                                setConfirm("before");
                              }}
                            >
                              <Undo2 />
                              {t(isCurrent ? "undoVersion" : "restoreBefore")}
                            </Button>
                          )}
                          {!isCurrent && version.after !== null && (
                            <Button
                              data-restore-after
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                setChunk(undefined);
                                setConfirm("after");
                              }}
                            >
                              {t("restoreAfter")}
                            </Button>
                          )}
                        </>
                      ))}
                  </>
                )}
              </footer>
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <GitBranch className="text-muted-foreground size-7" />
              <span className="font-medium">{t(session ? "waiting" : "emptyHistory")}</span>
              <p className="text-muted-foreground max-w-sm text-sm leading-6">
                {t(session ? "paste" : "historyIntro")}
              </p>
            </div>
          )}
        </article>
      </div>
    </main>
  );
}
