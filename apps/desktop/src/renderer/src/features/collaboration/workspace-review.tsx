import { useEffect, useMemo, useState, type ReactNode } from "react";
import { History, Undo2, Check, Plus, ClipboardCopy } from "lucide-react";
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
import { Comparison } from "../versions/comparison";
import { RecordSummary } from "../versions/record-summary";
import { rowClass, activeClass, ChangeFile, VersionColumns } from "../versions/columns";

type Props = {
  visible: boolean;
  composing: boolean;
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
export function ReviewWorkspace(props: Props) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "collaboration" });
  const {
    visible,
    composing,
    session,
    busy,
    decide,
    drafts,
    updateDraft,
    itemId,
    select,
    onBack,
    onNew,
    error,
    restore
  } = props;
  const [history, setHistory] = useState<{ items: RevisionInfo[]; next: number | null; query: string }>({
    items: [],
    next: null,
    query: ""
  });
  const { items: versions, next: more } = history;
  const [current, setCurrent] = useState<number | null>(null);
  const [detail, setDetail] = useState<Revision>();
  const [query, setQuery] = useState("");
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
    if (!visible || !task || !activeId) return;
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
  }, [visible, activeId, task, previewKey]);
  const view = preview?.key === previewKey ? preview.view : undefined;
  const selected = versions.find((row) => row.id === current) ?? (!session ? versions[0] : undefined);
  const selectedId = selected?.id;
  const version = selectedId === detail?.id ? detail : undefined;
  const item = selected === undefined && view ? active : undefined;
  const selectedGroup = selected?.groupId;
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
    if (!visible) return;
    let alive = true;
    const timer = setTimeout(
      () => {
        window.api.collaboration
          .history(undefined, query)
          .then(unwrapIpcResult)
          .then(({ items, next }) => {
            if (!alive) return;
            // Reopening the view shouldn't discard older pages when the archive hasn't changed.
            setHistory((previous) =>
              previous.query === query &&
              next !== null &&
              previous.items.length > items.length &&
              items.every((item, index) => previous.items[index].id === item.id)
                ? previous
                : { items, next, query }
            );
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
  }, [visible, session?.groupId, refresh, query]);
  useEffect(() => {
    if (!visible || !selectedId) return;
    let alive = true;
    window.api.collaboration
      .revision(selectedId)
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
  }, [visible, selectedId, refresh, session]);
  useEffect(() => {
    if (!visible || composing) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !e.defaultPrevented && !e.isComposing) {
        if (confirm) setConfirm(null);
        else onBack();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [visible, composing, onBack, busy, confirm]);
  async function loadMore() {
    try {
      if (!more || history.query !== query) return;
      const page = unwrapIpcResult(await window.api.collaboration.history(more, query));
      setHistory((prev) =>
        prev === history ? { items: [...prev.items, ...page.items], next: page.next, query } : prev
      );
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
  if (!visible) {
    // Keep the chosen task and any draft, but never carry a restore confirmation across views.
    if (confirm) setConfirm(null);
    return null;
  }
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
  function taskTitle(row: RevisionInfo) {
    return (
      row.goal ||
      (row.action === "undo" || row.action === "restore"
        ? t("version." + row.action) + " · " + row.file
        : row.reason || row.file || t("reply"))
    );
  }
  const liveTitle = props.description || session?.target || t("title");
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
    <VersionColumns
      kind="review"
      title={t("shortTitle")}
      action={
        !session && (
          <IconButton aria-label={t("newTask")} data-new-task onClick={onNew} disabled={busy}>
            <Plus />
          </IconButton>
        )
      }
      filesTitle={t("results")}
      record={
        (selected || session) && (
          <RecordSummary
            key={selected?.id ?? activeId}
            text={selected ? taskTitle(selected) : liveTitle}
            detail={selected?.reason || item?.reason}
          />
        )
      }
      filesFooter={
        session &&
        !selectedGroup && (
          <div className="border-divider flex shrink-0 flex-wrap items-center justify-center gap-1 border-t p-2">
            {props.taskActions}
          </div>
        )
      }
      timeline={
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {session && (
            <>
              <h3 className={activeClass}>{t("currentTask")}</h3>
              <button type="button" className={rowClass} aria-current={!selected} onClick={() => returnToTask(0)}>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-medium wrap-anywhere">{liveTitle}</span>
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
                  <span className="line-clamp-2 font-medium wrap-anywhere">{taskTitle(group)}</span>
                  <span className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
                    <span className="truncate">
                      {new Date(group.created).toLocaleDateString(i18n.language, { month: "numeric", day: "numeric" })}
                    </span>
                    <span className="shrink-0">· {files ? t("changes", { count: files }) : t("reply")}</span>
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
      }
      files={
        <>
          {files.map((changes) => {
            const row = changes[0];
            const marker = !row.file ? "" : row.deleted ? "D" : changes.some((x) => x.added) ? "A" : "M";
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
                <ChangeFile file={row.file} code={marker} />
                {changes.some((x) => x.state === "pending") && <span className="bg-primary size-1.5 rounded-full" />}
              </button>
            );
          })}
          {!files.length && <p className="text-muted-foreground px-2 py-4 text-xs">{t("noChanges")}</p>}
        </>
      }
    >
      <article
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        data-result={item?.id}
        data-history-detail={version?.id}
      >
        {(error || loadError) && (
          <p role="alert" className="bg-destructive/5 text-destructive px-4 py-2 text-xs">
            {error || t("historyError")}
          </p>
        )}
        {item || version ? (
          <>
            <header className="border-divider flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 font-medium wrap-anywhere select-text" dir="auto">
                  {file || t("reply")}
                </h3>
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
                            restore({ id: version.id, head: version.head, side: confirm, chunk }, version.file, () => {
                              setConfirm(null);
                              setCurrent(null);
                              setDetail(undefined);
                              setQuery("");
                              setRefresh((x) => x + 1);
                            })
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
            <History className="text-muted-foreground size-7" />
            <span className="font-medium">{t(session ? "waiting" : "emptyHistory")}</span>
            <p className="text-muted-foreground max-w-sm text-sm leading-6">{t(session ? "paste" : "historyIntro")}</p>
          </div>
        )}
      </article>
    </VersionColumns>
  );
}
