import { ActionHint } from "@/components/app/action-hint";
import type { RoleDrafts } from "./role-drafts";
import { RoleWorkspace, useRoleBook } from "./role-workspace";
import type { MemorySeed } from "@shared/role-memory";
import { MetadataNotice } from "./metadata-notice";
import type { MetadataIssue } from "@shared/workspace-care";
import { ItemMenu } from "@/components/app/item-menu";
import { ArchiveItems, ReviewFileItems, TaskItems, type ChatCommand } from "./review-menu";
import { GrantDetails } from "./grant-details";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronRight,
  UsersRound,
  Lightbulb,
  MessageSquareText,
  Star,
  History,
  ArrowLeftToLine,
  ArrowRightToLine,
  Undo2,
  Check,
  MessageSquarePlus,
  ClipboardCopy,
  X,
  Search
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  AccessRequest,
  ConversationSummary,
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
import { ConversationPanel } from "./conversation-panel";
import { useLocalDay } from "../note-workspace/hooks/use-local-day";
import { createFileDateFormatter } from "../note-workspace/lib/file-date";
import { Comparison } from "../versions/comparison";
import { PreviewPane } from "../versions/preview-pane";
import { ChangeHeading, RecordSummary } from "../versions/record-summary";
import { rowClass, activeClass, ChangeFile, revealChange, VersionColumns } from "../versions/columns";

type Props = {
  roleDrafts: RoleDrafts;
  root: string;
  showReview: () => void;
  visible: boolean;
  composing: boolean;
  session: ReviewSession | null;
  sessions: ReviewSession[];
  requests: AccessRequest[];
  approve: (request: AccessRequest) => void;
  deny: (request: AccessRequest) => void;
  switchSession: (task: string, access?: boolean) => void;
  accessTask?: string;
  clearAccess: () => void;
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
  const [roles, setRoles] = useState(false);
  const [seed, setSeed] = useState<MemorySeed>();
  const roleState = useRoleBook(props.root, visible);
  const zh = i18n.language.startsWith("zh");
  const stages = [t("history"), t("chat.tab"), zh ? "角色" : "Roles"];
  const enter = props.showReview;
  useEffect(() => {
    const listener = (event: Event) => {
      setSeed((event as CustomEvent<MemorySeed>).detail);
      setRoles(true);
      enter();
    };
    window.addEventListener("app:remember", listener);
    return () => window.removeEventListener("app:remember", listener);
  }, [enter]);
  function remember(value: MemorySeed) {
    setSeed(value);
    setRoles(true);
    setConfirm(null);
  }
  const today = useLocalDay(visible);
  const { t: noteText } = useTranslation("note");
  const formatDate = useMemo(
    () => createFileDateFormatter(today, i18n.language, noteText("yesterday")),
    [today, i18n.language, noteText]
  );
  const [problems, setProblems] = useState<MetadataIssue[]>([]);
  const incomplete = problems.length > 0;
  const [history, setHistory] = useState<{ items: RevisionInfo[]; next: number | null; query: string | null }>({
    items: [],
    next: null,
    query: null
  });
  const { items: versions, next: more } = history;
  const [current, setCurrent] = useState<number | null>(null);
  const [detail, setDetail] = useState<Revision>();
  const [query, setQuery] = useState("");
  const filterInput = useRef<HTMLInputElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const offsets = useRef({ tasks: 0, chats: 0 });
  const [refresh, setRefresh] = useState(0);
  const cancelChat = useRef<HTMLButtonElement>(null);
  const [requestChat, setRequestChat] = useState<{ id: string; action: ChatCommand }>();
  const [expand, setExpand] = useState<number>();
  const grantRef = useRef<HTMLDetailsElement>(null);
  const [chat, setChat] = useState<string>();
  const [archive, setArchive] = useState<{ rows: ConversationSummary[]; query: string | null }>({
    rows: [],
    query: null
  });
  const archives = archive.rows;
  const [showChats, setShowChats] = useState(false);
  const tab = showChats ? "chats" : "tasks";
  const fetching = (showChats ? archive : history).query !== query;
  useLayoutEffect(() => {
    if (visible && timeline.current) timeline.current.scrollTop = offsets.current[tab];
  }, [tab, visible]);

  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const [pending, setConfirm] = useState<{ request: RevisionRequest; ordinal?: number } | null>(null);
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
  const [pinned, setPinned] = useState<Revision>();
  const selected = showChats
    ? undefined
    : (versions.find((row) => row.id === current) ??
      (pinned?.id === current && !query ? pinned : undefined) ??
      (!session ? versions[0] : undefined));
  const selectedId = selected?.id;
  const version = selectedId === detail?.id ? detail : undefined;
  // The visible file can change while a history refresh is in flight.
  const confirm =
    version && pending?.request.id === version.id && pending.request.head === version.head ? pending : null;
  const item = !showChats && selected === undefined && view ? active : undefined;
  const selectedGroup = selected?.groupId;
  const selectedChat = showChats ? (archives.find((a) => a.groupId === chat) ?? archives[0]) : undefined;
  const previewChat =
    selectedChat?.groupId ?? (!showChats && selectedGroup && chat === selectedGroup ? chat : undefined);
  const { accessTask, clearAccess } = props;
  useLayoutEffect(() => {
    if (visible && accessTask && accessTask === task && grantRef.current) {
      grantRef.current.open = true;
      clearAccess();
    }
  }, [visible, task, accessTask, clearAccess]);
  const groups = useMemo(() => {
    const result = new Map<string, RevisionInfo[]>();
    for (const entry of versions) {
      if (props.sessions.some((s) => s.groupId === entry.groupId)) continue;
      const changes = result.get(entry.groupId) ?? [];
      changes.push(entry);
      result.set(entry.groupId, changes);
    }
    return Array.from(result.values());
  }, [versions, props.sessions]);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const timer = setTimeout(
      () => {
        window.api.collaboration
          .history(undefined, query)
          .then(unwrapIpcResult)
          .then(({ items, next, issues }) => {
            if (!alive) return;
            setProblems(issues);
            // Reopening the view shouldn't discard older pages when the archive hasn't changed.
            setHistory((previous) =>
              !issues.length &&
              previous.query === query &&
              next !== null &&
              previous.items.length > items.length &&
              items.every(
                (item, index) => previous.items[index].id === item.id && previous.items[index].goal === item.goal
              )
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
  }, [visible, session, refresh, query]);
  useEffect(() => {
    if (!visible || !showChats) return;
    let live = true;
    const timer = setTimeout(
      () => {
        window.api.collaboration
          .conversations(query)
          .then(unwrapIpcResult)
          .then((rows) => {
            if (!live) return;
            // Starring a different conversation can reorder the list. Pin even the implicit first row.
            setArchive({ rows, query });
            setChat((current) => (rows.some((row) => row.groupId === current) ? current : rows[0]?.groupId));
          })
          .catch(() => {
            if (live) setLoadError(true);
          });
      },
      query ? 160 : 0
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [visible, showChats, query, archiveRefresh, session]);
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
        if (alive) {
          setDetail(undefined);
          setConfirm(null);
          setLoadError(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [visible, selectedId, refresh, session]);
  useEffect(() => {
    if (!visible || composing || roles) return;
    const escape = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-slot=context-menu-content]")) return;
      if (e.key === "Escape" && !busy && !e.defaultPrevented && !e.isComposing) {
        if (cancelChat.current) cancelChat.current.click();
        else if (confirm) setConfirm(null);
        else if (previewChat || showChats) {
          setShowChats(false);
          setChat(undefined);
        } else onBack();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [visible, composing, onBack, busy, confirm, showChats, previewChat, roles]);
  async function loadMore() {
    try {
      if (!more || history.query !== query) return;
      const page = unwrapIpcResult(await window.api.collaboration.history(more, query));
      setProblems(page.issues);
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
  const files = (() => {
    type Result = { id: number; file: string; live: boolean; added: boolean; deleted: boolean; state: string };
    const rows = new Map<string, Result[]>();
    const add = (r: Result) => rows.set(r.file, [...(rows.get(r.file) ?? []), r]);
    if (selectedGroup) {
      for (const r of selected && !versions.some((row) => row.id === selected.id) ? [selected, ...versions] : versions)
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
  })();
  if (!visible) {
    // Never reopen the initial private excerpt on a subsequent visit to Roles.
    if (seed) setSeed(undefined);
    // Keep the chosen task and any draft, but never carry a restore confirmation across views.
    if (pending) setConfirm(null);
    if (expand) setExpand(undefined);
    if (requestChat) setRequestChat(undefined);
    return null;
  }
  const waitingForDetail =
    !item && !version && (showChats ? fetching : !!selected || !!active || (!session && fetching));
  const noMatches = !!query && !fetching && (showChats ? !archives.length : !selected && !session);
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
    setRequestChat(undefined);
    setExpand(undefined);
    setShowChats(false);
    setChat(undefined);
    select(itemId);
    setCurrent(id);
    setConfirm(null);
    setLoadError(false);
  };
  function filterHistory(text: string) {
    offsets.current = { tasks: 0, chats: 0 };
    if (timeline.current) timeline.current.scrollTop = 0;
    setQuery(text);
    setConfirm(null);
  }
  function clearFilter() {
    filterHistory("");
    filterInput.current?.focus();
  }
  const returnToTask = (id: number) => {
    setRequestChat(undefined);
    setExpand(undefined);
    setShowChats(false);
    setChat(undefined);
    setCurrent(null);
    select(id);
    setConfirm(null);
  };
  function focusSession(id: string, access = false) {
    returnToTask(0);
    if (access || id !== session?.task) props.switchSession(id, access);
  }
  const updateArchive = () => {
    setArchiveRefresh((x) => x + 1);
    setRefresh((x) => x + 1);
  };
  function switchTab(n: number) {
    setRoles(n === 2);
    setSeed(undefined);
    setShowChats(n === 1);
    setChat(undefined);
    setConfirm(null);
    setRequestChat(undefined);
  }
  const tabs = (
    <div className="bg-muted/60 mt-3 mb-2 flex shrink-0 gap-1 rounded-md p-0.5 first:mt-0 @max-[155px]/left:gap-0">
      {stages.map((label, n) => {
        const Icon = [History, MessageSquareText, UsersRound][n];
        return (
          <button
            key={n}
            type="button"
            data-chat-tab={n === 2 ? undefined : n === 1}
            data-role-tab={n === 2 || undefined}
            aria-pressed={roles ? n === 2 : showChats ? n === 1 : n === 0}
            aria-label={label}
            title={label}
            className="text-muted-foreground aria-pressed:text-foreground aria-pressed:bg-background relative flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-0.5 py-1.5 text-xs aria-pressed:shadow-sm"
            onClick={() => switchTab(n)}
          >
            <Icon className="size-3.5 shrink-0 @min-[138px]/left:@max-[226px]/left:hidden" />
            <span className="truncate @max-[138px]/left:hidden">{label}</span>
            {n === 2 && roleState.book.suggestions.length > 0 && (
              <i className="bg-primary absolute top-1 right-0.5 size-1.5 rounded-full" />
            )}
          </button>
        );
      })}
    </div>
  );
  async function fromRevision(row: Pick<RevisionInfo, "id" | "groupId">, scope: "task" | "file" = "file") {
    const r = await window.api.collaboration.memorySource(props.root, row.id, row.groupId, scope);
    if (!r.ok) return void toast.error(t("historyError"));
    remember(r.value);
  }
  if (roles)
    return (
      <RoleWorkspace
        drafts={props.roleDrafts}
        root={props.root}
        state={roleState}
        tabs={tabs}
        waiting={props.requests.length}
        initial={seed}
        onExit={() => switchTab(0)}
        onOpen={async (source) => {
          if (source.kind === "archive") {
            const result = await window.api.collaboration.conversations("");
            if (!result.ok || !result.value.some((r) => r.groupId === source.group))
              return void toast.error(t("chat.empty"));
            filterHistory("");
            switchTab(1);
            setChat(source.group);
          } else if (source.revision) {
            const result = await window.api.collaboration.revision(source.revision);
            if (!result.ok || result.value.groupId !== source.group) return void toast.error(t("historyError"));
            setPinned(result.value);
            filterHistory("");
            switchTab(0);
            changeVersion(source.revision);
          }
        }}
      />
    );
  return (
    <VersionColumns
      kind="review"
      title={t("shortTitle")}
      action={
        <ActionHint>
          <IconButton aria-label={t("newTask")} data-new-task onClick={onNew} disabled={busy}>
            <MessageSquarePlus />
          </IconButton>
        </ActionHint>
      }
      filesTitle={t(showChats ? "chat.title" : "results")}
      record={
        !showChats &&
        (selected || session) && (
          <RecordSummary
            key={selected?.id ?? activeId}
            text={selected ? taskTitle(selected) : liveTitle}
            detail={selected?.reason || item?.reason}
          />
        )
      }
      filesFooter={
        <>
          {!previewChat && (item ? citations.length > 0 : !!version?.sourceCount) && (
            <details
              open={!!version && expand === version.id ? true : undefined}
              onToggle={(e) => {
                if (!e.currentTarget.open && expand === version?.id) setExpand(undefined);
              }}
              data-review-sources
              key={item ? "p" + item.id : "r" + version?.id}
              className="group border-divider text-muted-foreground shrink-0 border-t px-2 py-1 text-xs"
            >
              <summary className="hover:bg-muted hover:text-foreground flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md px-1.5 font-medium">
                <ChevronRight aria-hidden className="size-3.5 shrink-0 group-open:rotate-90" />
                {item ? t("sources", { count: citations.length }) : t("taskSources", { count: version?.sourceCount })}
              </summary>
              <ul className="max-h-[min(18vh,8rem)] space-y-2 overflow-y-auto overscroll-contain px-2 py-1 leading-5 wrap-anywhere select-text">
                {item
                  ? citations.map((c, i) => (
                      <li key={i}>
                        {t("source", { file: c.file, version: c.version, line: c.line })}
                        <p className="text-foreground mt-1">{c.excerpt}</p>
                      </li>
                    ))
                  : version?.sources.map((s) => (
                      <li key={s} dir="auto">
                        {s}
                      </li>
                    ))}
              </ul>
            </details>
          )}
          {session && !showChats && !selectedGroup && (
            <GrantDetails ref={grantRef} session={session} key={session.task} />
          )}
          {session && !showChats && !selectedGroup && (
            <div className="border-divider flex shrink-0 flex-wrap items-center justify-center gap-1 border-t p-2">
              {props.taskActions}
            </div>
          )}
        </>
      }
      timeline={
        <div className="flex min-h-0 flex-1 flex-col p-2 @max-[124px]/left:px-1">
          {(props.requests.length > 0 || session) && (
            <div className="max-h-[45%] shrink-0 overflow-y-auto" data-collab-sessions>
              {props.requests.length > 0 && <h3 className={activeClass}>{t("accessPending")}</h3>}
              {props.requests.map((request) => (
                <div
                  key={request.id}
                  data-access-request
                  className="border-divider mb-1 space-y-1 rounded-md border p-2"
                >
                  <div title={request.goal} className="line-clamp-2 text-xs wrap-anywhere">
                    {request.goal}
                  </div>
                  <div className="text-muted-foreground font-mono text-xs wrap-anywhere">
                    {request.id.slice(0, 6)} {request.role}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button data-review-request size="xs" disabled={busy} onClick={() => props.approve(request)}>
                      {t("reviewRequest")}
                    </Button>
                    <Button
                      data-deny-request
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => props.deny(request)}
                    >
                      {t("denyAccess")}
                    </Button>
                  </div>
                </div>
              ))}
              {session && (
                <h3 className={activeClass}>
                  {t("currentTask")} · {props.sessions.length}
                </h3>
              )}
              {props.sessions.map((s) => {
                const count = s.proposals.filter((p) => p.state === "pending").length;
                const title = s.goal || s.target || t("title");
                return (
                  <ItemMenu
                    key={s.task}
                    items={
                      <TaskItems
                        title={title}
                        view={() => focusSession(s.task)}
                        access={() => focusSession(s.task, true)}
                      />
                    }
                  >
                    <button
                      type="button"
                      className={rowClass}
                      data-version-row
                      data-session-row
                      aria-current={s.task === session?.task && !selected && !showChats}
                      disabled={busy}
                      onClick={() => focusSession(s.task)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium wrap-anywhere" title={title}>
                          {title}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-xs wrap-anywhere">
                          {t(
                            s.scope === "materials"
                              ? "activeResources"
                              : s.scope === "project"
                                ? "activeProject"
                                : "active",
                            {
                              scope: t(s.scope),
                              count: s.scope === "materials" ? s.documentCount : s.count,
                              time: new Date(s.expires).toLocaleTimeString(i18n.language, {
                                hour: "2-digit",
                                minute: "2-digit"
                              })
                            }
                          )}
                        </span>
                        {(s.requestCode ||
                          s.readOnly ||
                          s.historyCount ||
                          s.discussionCount ||
                          s.documentCount ||
                          s.liveContext ||
                          count > 0) && (
                          <span className="text-primary block text-xs wrap-anywhere">
                            {[
                              s.requestCode,
                              s.memory?.role,
                              s.historyCount ? t("historyCount", { count: s.historyCount }) : null,
                              s.historyText ? t("fullBadge") : null,
                              s.discussionCount ? t("chatCount", { count: s.discussionCount }) : null,
                              s.liveContext ? t("liveBadge") : null,
                              s.documentCount ? t("documentCount", { count: s.documentCount }) : null,
                              s.readOnly ? t("readOnlyBadge") : null,
                              count ? t("pendingLabel", { count }) : null
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                        {s.tracking && (
                          <span className="text-muted-foreground mt-1 block text-xs" data-tracking={s.tracking}>
                            {t("tracking." + s.tracking)}
                          </span>
                        )}
                        {s.referenceCount > 0 && (
                          <span className="text-muted-foreground block text-xs">
                            {t("readOnlyCount", { count: s.referenceCount })}
                          </span>
                        )}
                      </span>
                    </button>
                  </ItemMenu>
                );
              })}
            </div>
          )}
          {tabs}
          {(showChats || versions.length > 0 || history.query || query) && (
            <div className="border-border bg-background focus-within:border-ring mb-2 flex h-8 shrink-0 items-center gap-1 rounded-md border px-1.5">
              <Search aria-hidden className="text-muted-foreground size-3.5 shrink-0 @max-[146px]/left:hidden" />
              <input
                type="search"
                ref={filterInput}
                maxLength={3000}
                placeholder={t("searchHistory")}
                aria-label={t("filterHistory")}
                value={query}
                onChange={(e) => filterHistory(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.stopPropagation();
                    filterHistory("");
                  }
                }}
                className="placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-xs text-ellipsis outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <IconButton
                  size="icon-xs"
                  data-clear-history-search
                  aria-label={t("clearSearch")}
                  onClick={clearFilter}
                >
                  <X />
                </IconButton>
              )}
            </div>
          )}
          <div
            ref={timeline}
            data-review-timeline
            aria-busy={fetching}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            onScroll={(e) => {
              offsets.current[tab] = e.currentTarget.scrollTop;
            }}
          >
            {showChats &&
              archives.map((c) => (
                <ItemMenu
                  key={c.groupId}
                  items={
                    <ArchiveItems
                      record={c}
                      update={updateArchive}
                      run={(action) => {
                        setChat(c.groupId);
                        setRequestChat({ id: c.groupId, action });
                      }}
                    />
                  }
                >
                  <button
                    type="button"
                    data-version-row
                    data-snapshot-row
                    className={rowClass}
                    aria-current={selectedChat?.groupId === c.groupId}
                    onClick={() => {
                      setRequestChat(undefined);
                      setChat(c.groupId);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 font-medium wrap-anywhere">{c.title || t("chat.title")}</span>
                      <span
                        className="text-muted-foreground mt-0.5 block text-xs"
                        title={new Date(c.created).toLocaleString(i18n.language)}
                      >
                        {formatDate(new Date(c.created).toString())}
                      </span>
                    </span>
                    {c.starred && <Star className="text-primary size-3.5 shrink-0 fill-current" />}
                  </button>
                </ItemMenu>
              ))}

            {!showChats &&
              groups.map((rows) => {
                const group = rows[0];
                const files = new Set(rows.filter((row) => row.file).map((row) => row.file)).size;
                return (
                  <ItemMenu
                    key={group.groupId}
                    items={
                      <TaskItems
                        remember={() => fromRevision(group, "task")}
                        title={taskTitle(group)}
                        view={() => changeVersion(group.id)}
                        chat={
                          group.origin === "codex"
                            ? () => {
                                changeVersion(group.id);
                                setChat(group.groupId);
                              }
                            : undefined
                        }
                        sources={
                          group.sourceCount
                            ? () => {
                                changeVersion(group.id);
                                setExpand(group.id);
                              }
                            : undefined
                        }
                      />
                    }
                  >
                    <button
                      data-version-row
                      data-history-task={group.groupId}
                      type="button"
                      className={rowClass}
                      aria-current={selectedGroup === group.groupId}
                      onClick={() => changeVersion(group.id)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium wrap-anywhere">{taskTitle(group)}</span>
                        <span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-1 text-xs">
                          <span title={new Date(group.created).toLocaleString(i18n.language)}>
                            {formatDate(new Date(group.created).toString())}
                          </span>
                          <span className="shrink-0">· {files ? t("changes", { count: files }) : t("reply")}</span>
                        </span>
                      </span>
                    </button>
                  </ItemMenu>
                );
              })}
            {!showChats && !groups.length && !fetching && session && (
              <div className="text-muted-foreground px-2 py-3 text-xs">{t(query ? "noMatches" : "emptyHistory")}</div>
            )}
            {!showChats && more && (
              <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
                {t("showMore")}
              </Button>
            )}
          </div>
        </div>
      }
      files={
        <>
          {showChats && selectedChat && <RecordSummary text={selectedChat.title || t("chat.title")} />}
          {!showChats && selected?.origin === "codex" && (
            <button
              type="button"
              className={rowClass}
              data-version-row
              data-turn-conversation
              ref={previewChat ? revealChange : undefined}
              aria-current={!!previewChat}
              onClick={() => {
                setConfirm(null);
                setChat(selectedGroup);
              }}
            >
              <MessageSquareText className="size-4 shrink-0" />
              {t("chat.title")}
            </button>
          )}
          {!showChats && selected?.origin === "unverified" && (
            <p className="text-muted-foreground p-2 text-xs">{t("tracking.unavailable")}</p>
          )}
          {!showChats && !!selected?.omitted && (
            <p className="text-muted-foreground p-2 text-xs">{t("omitted", { count: selected.omitted })}</p>
          )}
          {!showChats && !!selected?.commits?.length && (
            <details className="text-muted-foreground px-2 pb-1 text-xs">
              <summary className="cursor-pointer">{t("commits", { count: selected.commits.length })}</summary>
              {selected.commits.map((hash) => (
                <p key={hash} className="mt-1 font-mono wrap-anywhere select-text">
                  {hash}
                </p>
              ))}
            </details>
          )}
          {!showChats &&
            files.map((changes) => {
              const row = changes[0];
              const marker = !row.file ? "" : row.deleted ? "D" : changes.some((x) => x.added) ? "A" : "M";
              const current = !previewChat && row.file === (selected?.file ?? chosen?.file);
              const inspect = () => (row.live ? returnToTask(row.id) : changeVersion(row.id));
              return (
                <ItemMenu
                  key={row.file}
                  items={
                    <ReviewFileItems
                      remember={
                        !row.live && row.file && selectedGroup
                          ? () => fromRevision({ id: row.id, groupId: selectedGroup })
                          : undefined
                      }
                      file={row.file}
                      revision={row.live ? undefined : row.id}
                      disabled={busy || (!row.live && incomplete)}
                      select={inspect}
                      onOpened={onBack}
                      restore={(request) => {
                        inspect();
                        setConfirm({ request });
                      }}
                    />
                  }
                >
                  <button
                    type="button"
                    className={rowClass}
                    aria-current={current || undefined}
                    ref={current ? revealChange : undefined}
                    data-proposal={row.live ? row.id : undefined}
                    data-revision={!row.live ? row.id : undefined}
                    data-state={row.state}
                    data-version-row
                    data-change={marker}
                    onClick={inspect}
                  >
                    <ChangeFile file={row.file} code={marker} />
                    {changes.some((x) => x.state === "pending") && (
                      <span className="bg-primary size-1.5 rounded-full" />
                    )}
                  </button>
                </ItemMenu>
              );
            })}
          {!showChats && (selected || session) && !files.length && (
            <p className="text-muted-foreground px-2 py-4 text-xs">{t("noChanges")}</p>
          )}
        </>
      }
    >
      <PreviewPane
        key={previewChat ? "chat" : "files"}
        pending={waitingForDetail && !previewChat && !error && !loadError}
        data-result={item?.id}
        data-history-detail={version?.id}
      >
        {incomplete && !showChats && (
          <MetadataNotice
            issues={problems}
            reload={() => {
              setConfirm(null);
              setRefresh((n) => n + 1);
            }}
          />
        )}
        {(error || loadError) && (
          <p role="alert" className="bg-destructive/5 text-destructive px-4 py-2 text-xs">
            {error || t("historyError")}
            {loadError && (
              <Button
                className="ml-2"
                size="xs"
                variant="outline"
                onClick={() => {
                  setRefresh((n) => n + 1);
                  setLoadError(false);
                }}
              >
                {i18n.language.startsWith("zh") ? "重试" : "Retry"}
              </Button>
            )}
          </p>
        )}
        {previewChat ? (
          <ConversationPanel
            book={roleState.book}
            remember={remember}
            groupId={previewChat}
            cancelRef={cancelChat}
            key={previewChat}
            onUpdate={updateArchive}
            starred={selectedChat?.starred}
            requested={requestChat?.id === previewChat ? requestChat : undefined}
            consume={() => setRequestChat(undefined)}
          />
        ) : waitingForDetail ? null : noMatches ? (
          <div data-review-empty className="text-muted-foreground m-auto flex flex-col items-center gap-3 p-4 text-sm">
            <Search className="size-6" />
            <span>{t("noMatches")}</span>
            <Button size="sm" variant="outline" onClick={clearFilter}>
              {t("clearSearch")}
            </Button>
          </div>
        ) : showChats ? (
          <div className="text-muted-foreground m-auto max-w-xs p-4 text-center text-sm">{t("chat.none")}</div>
        ) : item || version ? (
          <>
            <header className="border-divider flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
              <ChangeHeading key={file} file={file || t("reply")} />
              {item && view?.conflict && <span className="text-destructive text-xs">{t("overlap")}</span>}
              {item && <span className="text-muted-foreground text-xs">{t(item.state)}</span>}
              {version && (
                <span className="text-muted-foreground text-xs">
                  {new Date(version.created).toLocaleString(i18n.language)}
                </span>
              )}
              {version && (
                <ActionHint>
                  <IconButton
                    size="icon-xs"
                    data-remember-revision
                    aria-label={zh ? "从此文件提炼…" : "Extract from this file…"}
                    onClick={() => fromRevision(version)}
                  >
                    <Lightbulb />
                  </IconButton>
                </ActionHint>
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
              pendingChange={confirm?.ordinal}
              onNavigate={confirm?.ordinal ? () => setConfirm(null) : undefined}
              onRestore={
                !incomplete && version && version.before !== null && version.after !== null
                  ? (position, ordinal) => {
                      setConfirm({
                        request: { id: version.id, head: version.head, side: "before", chunk: position },
                        ordinal
                      });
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
            <footer className="border-divider flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5 empty:hidden">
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
              {version &&
                !answer &&
                (confirm ? (
                  <>
                    <span
                      role="status"
                      data-restore-description
                      className="text-muted-foreground mr-auto min-w-36 flex-1 text-xs leading-5"
                    >
                      {confirm.ordinal
                        ? t("restoreChunk", { changeNumber: confirm.ordinal })
                        : t(version[confirm.request.side] === null ? "trashWarning" : "restoreWarning")}
                    </span>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(null)}>
                      {t("cancel")}
                    </Button>
                    <Button
                      data-confirm-restore
                      size="sm"
                      disabled={busy || incomplete}
                      onClick={() =>
                        restore(confirm.request, version.file, () => {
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
                        disabled={busy || incomplete}
                        variant="outline"
                        onClick={() => {
                          setConfirm({ request: { id: version.id, head: version.head, side: "before" } });
                        }}
                      >
                        <ArrowLeftToLine />
                        {t(isCurrent ? "undoVersion" : "restoreBefore")}
                      </Button>
                    )}
                    {!isCurrent && version.after !== null && (
                      <Button
                        data-restore-after
                        size="sm"
                        disabled={busy || incomplete}
                        onClick={() => {
                          setConfirm({ request: { id: version.id, head: version.head, side: "after" } });
                        }}
                      >
                        <ArrowRightToLine />
                        {t("restoreAfter")}
                      </Button>
                    )}
                  </>
                ))}
            </footer>
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto p-6 text-center">
            <History className="text-muted-foreground size-7" />
            <span className="font-medium">
              {t(session?.tracking ? "tracking." + session.tracking : session ? "waiting" : "emptyHistory")}
            </span>
            <p className="text-muted-foreground max-w-sm text-sm leading-6">
              {t(
                session?.tracking
                  ? "trackingHint." + session.tracking
                  : session?.claimed || session?.requestCode
                    ? "granted"
                    : session?.scope === "project"
                      ? "projectPaste"
                      : session
                        ? "paste"
                        : props.requests.length
                          ? "requestIntro"
                          : "historyIntro"
              )}
            </p>
            {!session && !selected && !loadError && (
              <Button variant="outline" size="sm" onClick={onNew} disabled={busy}>
                <MessageSquarePlus />
                {t("newTask")}
              </Button>
            )}
          </div>
        )}
      </PreviewPane>
    </VersionColumns>
  );
}
