import { useState, useLayoutEffect, useEffect, useEffectEvent, useCallback, useRef, type ReactNode } from "react";
import { draftKey, type EditPage, type RoleDrafts } from "./role-drafts";
import { toast } from "sonner";
import {
  BookMarked,
  UserRoundPlus,
  NotebookPen,
  Files,
  UserRound,
  Copy,
  Pencil,
  ToggleLeft,
  ToggleRight,
  Trash2,
  UserRoundPen,
  ChevronRight
} from "lucide-react";
import {
  latest,
  memoryRef,
  type MemoryShare,
  type MemoryAction,
  type MemorySeed,
  type MemorySource,
  type RoleBook,
  type MemoryEntry,
  type ProjectRole
} from "@shared/role-memory";
import { ItemMenu, MoreMenu } from "@/components/app/item-menu";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { Button, IconButton } from "@/components/ui/button";
import { exportIpc } from "@/ipc";
import { activeClass, rowClass, VersionColumns } from "../versions/columns";
import { field, MemoryPicker, muted, useLabels } from "./memory-access";
import { MemoryEditor, RoleEditor, SourceLabel, type Send } from "./memory-editor";

const empty: RoleBook = { roles: [], entries: [], suggestions: [], damaged: 0 };
export function useRoleBook(root: string, active: boolean) {
  const [book, setBook] = useState(empty);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    const r = await window.api.collaboration.memory(root, { type: "list" });
    if (seq.current !== n) return;
    setError(!r.ok);
    if (r.ok) setBook(r.value);
  }, [root]);
  useEffect(() => {
    if (!active) return;
    const counter = seq;
    let timer = setTimeout(load, 0);
    const request = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 50);
    };
    const off = window.api.collaboration.onMemoryChanged(request);
    window.addEventListener("focus", request);
    return () => {
      counter.current++;
      clearTimeout(timer);
      off();
      window.removeEventListener("focus", request);
    };
  }, [active, load]);
  return { book, setBook, error, load };
}

type Screen =
  | EditPage
  | { kind: "extract"; seed: MemorySeed }
  | { kind: "preview" }
  | { kind: "profile" }
  | { kind: "read"; id?: string };

export function RoleWorkspace({
  root,
  drafts,
  state,
  tabs,
  onOpen,
  onExit,
  initial,
  waiting
}: {
  root: string;
  drafts: RoleDrafts;
  state: ReturnType<typeof useRoleBook>;
  tabs: ReactNode;
  onOpen: (source: MemorySource) => void;
  onExit: () => void;
  initial?: MemorySeed;
  waiting: number;
}) {
  const l = useLabels();
  const { book, setBook, error, load } = state;
  const [resumed] = useState(() => (!initial && drafts.resume ? drafts.items.get(drafts.resume) : undefined));
  const [owner, setOwner] = useState<string | null>(resumed?.owner ?? null);
  const [screen, setScreen] = useState<Screen>(
    initial
      ? initial.preview
        ? { kind: "extract", seed: initial }
        : { kind: "entry", seed: initial }
      : (resumed?.page ?? { kind: "read" })
  );
  const editorKey = screen.kind === "entry" || screen.kind === "role" ? draftKey(screen, owner) : "";
  useLayoutEffect(() => {
    drafts.activate(editorKey);
  }, [drafts, editorKey]);
  const pendingDrafts = [...drafts.items].filter(
    ([k, v]) => k !== editorKey && (v.owner === owner || (v.page.kind === "role" && !v.page.edit))
  );
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<MemoryAction["type"]>();
  const [message, setMessage] = useState("");
  const [forget, setForget] = useState<MemoryEntry>();
  const [include, setInclude] = useState(false);
  const [preview, setPreview] = useState<MemoryShare>();
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const navigation = useRef(0);
  const role = book.roles.find((r) => r.id === owner);
  const enabled = !owner || role?.active;
  const list = book.entries.filter((e) => e.role === owner || (owner && e.role === null));
  const matches = (text: string) => text.toLowerCase().includes(filter.trim().toLowerCase());
  const entries = list.filter((e) => matches(latest(e).title + " " + latest(e).text));
  const suggestions = book.suggestions.filter((x) => x.role === owner && matches(x.title + " " + x.text));
  const entry = screen.kind === "read" ? (entries.find((x) => x.id === screen.id) ?? entries[0]) : undefined;
  function go(s: Screen, scope = owner) {
    navigation.current++;
    setMessage("");
    setForget(undefined);
    setInclude(false);
    const cached = s.kind === "entry" || s.kind === "role" ? drafts.items.get(draftKey(s, scope)) : undefined;
    setScreen(cached?.page ?? s);
    setOwner(scope);
    setRevision((i) => i + 1);
    setFilter("");
  }
  const clear = () => drafts.discard(editorKey);
  const cancel = () => {
    if (drafts.items.has(editorKey) && !window.confirm(l("放弃未保存的修改？", "Discard unsaved changes?"))) return;
    clear();
    go({ kind: "read" });
  };
  const escapeEditor = useEffectEvent(cancel);
  function pinCurrent() {
    if (screen.kind === "read" && entry && !screen.id) setScreen({ kind: "read", id: entry.id });
  }
  const send: Send = async (action) => {
    if (busy && action.type !== "cancel") return;
    setBusy(action.type);
    setMessage("");
    try {
      const r = await window.api.collaboration.memory(root, action);
      if (!r.ok) {
        void load();
        setMessage(
          action.type === "extract"
            ? l(
                "提炼未完成。请检查连接、来源大小和内容后重试。",
                "Extraction did not finish. Check client and source size."
              )
            : l(
                "未保存。请核对重名、当前版本和工作区权限。",
                "Not saved. Check duplicate names, revisions and workspace access."
              )
        );
        return;
      }
      setBook(r.value);
      return r.value;
    } finally {
      setBusy(undefined);
    }
  };
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.isComposing ||
        busy ||
        (e.target instanceof Element && e.target.closest("[data-slot=context-menu-content]"))
      )
        return;
      if (forget) setForget(undefined);
      else if (filter) setFilter("");
      else if (screen.kind !== "read") {
        escapeEditor();
      } else onExit();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [screen, busy, forget, filter, onExit]);
  function roleActions(r: ProjectRole) {
    return (
      <>
        <ContextMenuItem data-edit-role onClick={() => go({ kind: "role", edit: r }, r.id)}>
          <Pencil />
          {l("编辑角色", "Edit profile")}
        </ContextMenuItem>
        <ContextMenuItem data-copy-role onClick={() => go({ kind: "role", edit: r, copy: true }, r.id)}>
          <Copy />
          {l("复制设定", "Duplicate profile")}
        </ContextMenuItem>
        <ContextMenuItem
          data-disable-role
          disabled={!!busy}
          onClick={async () => {
            pinCurrent();
            await send({ type: "role", base: memoryRef(r), name: r.name, brief: r.brief, active: !r.active });
          }}
        >
          {r.active ? <ToggleLeft /> : <ToggleRight />}
          {r.active ? l("停用角色", "Disable role") : l("重新启用", "Enable role")}
        </ContextMenuItem>
      </>
    );
  }
  function entryActions(e: MemoryEntry) {
    const active = latest(e).active;
    return (
      <>
        <ContextMenuItem data-edit-memory onClick={() => go({ kind: "entry", entry: e }, e.role)}>
          <Pencil />
          {l("修订记忆", "Revise")}
        </ContextMenuItem>
        <ContextMenuItem
          data-toggle-entry
          disabled={!!busy}
          onClick={async () => {
            pinCurrent();
            await send({ type: "toggle", base: memoryRef(e), active: !active });
          }}
        >
          {active ? <ToggleLeft /> : <ToggleRight />}
          {active ? l("停用", "Disable") : l("重新启用", "Enable")}
        </ContextMenuItem>
        <ContextMenuItem
          variant="destructive"
          data-forget-memory
          disabled={!!busy || drafts.items.has(draftKey({ kind: "entry", entry: e }, e.role))}
          onClick={() => {
            pinCurrent();
            setForget(e);
          }}
        >
          <Trash2 />
          {l("删除记忆…", "Remove memory…")}
        </ContextMenuItem>
      </>
    );
  }
  const openPreview = () => {
    setPreview({ role: role && memoryRef(role), entries: [], suggestions: false });
    go({ kind: "preview" });
  };
  const previewRole = role?.name ?? l("项目共识", "project agreements");
  const name = role?.name ?? l("项目共识", "Project agreements");
  const save = (e: MemoryEntry) => go({ kind: "read", id: e.id }, e.role);
  const label = (e: MemoryEntry) =>
    !latest(e).active
      ? l("已停用", "Disabled")
      : e.stale
        ? l("待核对", "Verify")
        : e.role
          ? l("角色经验", "Experience")
          : l("项目共识", "Project");
  const selected = entry && latest(entry);
  const actionName = l("新建角色", "New role");
  const newEntry = l("新增记忆", "Add memory");
  const more = l("更多", "More");
  const extras = book.suggestions.filter((x) => x.role !== owner).length;
  const material = screen.kind === "extract" ? screen.seed : undefined;
  const body = material?.preview;
  const sourceSize = [material?.text, ...(include ? [body?.before, body?.after, body?.taskFiles?.join("\n")] : [])]
    .filter(Boolean)
    .join("\n\n")
    .trim().length;
  const prompt =
    l(
      "$zhiyuan-notes 请向纸鸢申请使用" + (role ? "角色" : "") + "「" + previewRole + "」。",
      "$zhiyuan-notes Request access to Zhiyuan " + (role ? "role " : "") + previewRole + ". "
    ) + query;
  const roleMenu = (r: ProjectRole) => <MoreMenu label={more}>{roleActions(r)}</MoreMenu>;
  return (
    <VersionColumns
      kind="review"
      title={l("协作", "Work")}
      action={
        <IconButton data-new-role title={actionName} aria-label={actionName} onClick={() => go({ kind: "role" })}>
          <UserRoundPlus />
        </IconButton>
      }
      timeline={
        <div className="flex min-h-0 flex-1 flex-col p-2 @max-[124px]/left:px-1">
          {tabs}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {waiting > 0 && (
              <button className="text-primary px-2 py-1 text-xs" onClick={onExit}>
                {l("待授权", "Requests")} · {waiting}
              </button>
            )}
            <h3 className={activeClass}>{l("当前工作区", "Workspace")}</h3>
            <button
              className={rowClass}
              data-version-row
              data-role-project
              aria-current={!owner}
              onClick={() => go({ kind: "read" }, null)}
            >
              <BookMarked className="size-4 shrink-0" />
              <span className="truncate">{l("项目共识", "Project")}</span>
            </button>
            <h3 className={activeClass}>{l("项目角色", "Roles")}</h3>
            {book.roles.map((r) => (
              <ItemMenu key={r.id} items={roleActions(r)}>
                <button
                  title={r.name}
                  type="button"
                  className={rowClass}
                  data-version-row
                  data-role-row={r.id}
                  aria-current={owner === r.id}
                  onClick={() => go({ kind: r.active ? "read" : "profile" }, r.id)}
                >
                  <UserRound className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {!r.active ? (
                    <span className={muted + " shrink-0"}>{l("停用", "Off")}</span>
                  ) : (
                    book.suggestions.some((x) => x.role === r.id) && (
                      <span className="bg-primary size-1.5 shrink-0 rounded-full" />
                    )
                  )}
                </button>
              </ItemMenu>
            ))}
            {!book.roles.length && (
              <button className={rowClass} onClick={() => go({ kind: "role" })}>
                <UserRoundPlus className="size-4" />
                {actionName}
              </button>
            )}
          </div>
        </div>
      }
      filesTitle={
        <>
          <span className="min-w-0 flex-1 truncate" title={name}>
            {name}
          </span>
          {enabled && (
            <IconButton
              size="icon-xs"
              data-new-memory
              aria-label={newEntry}
              title={newEntry}
              onClick={() => go({ kind: "entry" })}
            >
              <NotebookPen />
            </IconButton>
          )}
          {role && roleMenu(role)}
        </>
      }
      record={
        <div className="px-2 pb-2">
          {role && (
            <button
              className={rowClass}
              aria-current={screen.kind === "profile"}
              onClick={() => go({ kind: "profile" })}
              data-role-profile
            >
              <UserRoundPen className="size-4 shrink-0" />
              <span className="flex-1 truncate">{l("角色设定", "Profile")}</span>
              <ChevronRight className="size-3" />
            </button>
          )}
          <input
            className={field + " mt-1 text-xs"}
            type="search"
            data-filter-memory
            placeholder={l("搜索记忆", "Find a memory")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      }
      files={
        <>
          {pendingDrafts.length > 0 && <h3 className={activeClass}>{l("未保存", "Unsaved")}</h3>}
          {pendingDrafts.map(([key, item]) => (
            <button key={key} className={rowClass} data-resume-draft onClick={() => go(item.page, item.owner)}>
              <Pencil className="size-3 shrink-0" />
              <span className="truncate">
                {item.fields.title || (item.page.kind === "role" ? actionName : newEntry)}
              </span>
            </button>
          ))}
          {suggestions.length > 0 && (
            <h3 className={activeClass}>
              {l("待确认", "Review")} · {suggestions.length}
            </h3>
          )}
          {suggestions.map((d) => (
            <ItemMenu
              key={d.id}
              items={
                <>
                  <ContextMenuItem data-review-suggestion onClick={() => go({ kind: "entry", draft: d })}>
                    <NotebookPen />
                    {l("审阅建议", "Review suggestion")}
                  </ContextMenuItem>
                  {d.source.group && (d.source.revision || d.source.kind === "archive") && (
                    <ContextMenuItem onClick={() => onOpen(d.source)}>
                      <Files />
                      {l("查看来源", "View source")}
                    </ContextMenuItem>
                  )}
                </>
              }
            >
              <button
                className={rowClass}
                data-version-row
                data-memory-draft={d.id}
                aria-current={screen.kind === "entry" && screen.draft?.id === d.id}
                onClick={() => go({ kind: "entry", draft: d })}
              >
                <span className="bg-primary size-1.5 shrink-0 rounded-full" />
                <span className="line-clamp-2 wrap-anywhere">
                  {d.counterEvidence && <span className="text-destructive">{l("冲突", "Conflict")} · </span>}
                  {d.title}
                </span>
              </button>
            </ItemMenu>
          ))}
          {extras > 0 && !filter && (
            <button
              className="text-primary w-full px-2 py-1 text-left text-xs"
              data-other-suggestions
              onClick={() => {
                const first = book.suggestions.find((x) => x.role !== owner);
                if (first) go({ kind: "entry", draft: first }, first.role);
              }}
            >
              {l("其他待确认", "Other pending")} · {extras}
            </button>
          )}
          <h3 className={activeClass}>
            {l("长期记忆", "Long-term memory")} · {entries.length}
          </h3>
          {entries.map((e) => (
            <ItemMenu key={e.id} items={entryActions(e)}>
              <button
                type="button"
                className={rowClass}
                data-version-row
                data-memory-row={e.id}
                aria-current={entry?.id === e.id}
                onClick={() => {
                  setScreen({ kind: "read", id: e.id });
                  setMessage("");
                  setForget(undefined);
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 wrap-anywhere">{latest(e).title}</span>
                  <span className={e.stale ? "text-destructive text-xs" : muted}>
                    {label(e)} · v{e.versions.length}
                  </span>
                </span>
              </button>
            </ItemMenu>
          ))}
          {!entries.length && <p className={muted + " px-2"}>{l("暂无匹配的记忆", "No memories found")}</p>}
        </>
      }
      filesFooter={
        <div className="border-divider border-t p-2">
          <Button
            size="sm"
            variant="outline"
            data-preview-memory
            className="w-full min-w-0"
            disabled={!enabled}
            onClick={openPreview}
          >
            <span className="truncate">{l("模拟授权", "Simulate access")}</span>
          </Button>
        </div>
      }
    >
      <section data-role-pane className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain text-sm select-text">
        <div className="mx-auto max-w-3xl space-y-4 p-5" key={revision}>
          {forget && (
            <div className="bg-background sticky top-0 z-10 space-y-2 border-b py-2">
              <strong className="wrap-anywhere">{latest(forget).title}</strong>
              <p className="text-destructive">
                {l(
                  "将删除该记忆的全部版本和本地副本，保留来源任务和对话。",
                  "Remove all versions and the backup of this memory. Source tasks and chats remain."
                )}
              </p>
              <Button
                variant="destructive"
                size="sm"
                data-confirm-forget
                disabled={!!busy}
                onClick={async () => {
                  if (await send({ type: "forget", base: memoryRef(forget) })) setForget(undefined);
                }}
              >
                {l("确认删除", "Delete")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setForget(undefined)}>
                {l("取消", "Cancel")}
              </Button>
            </div>
          )}
          {(error || book.damaged > 0 || message) && (
            <div className="text-destructive flex flex-wrap items-center gap-2 text-xs" role="alert">
              {message ||
                l("部分记录无法读取，已停止共享受影响的内容。", "Some entries are unreadable and cannot be shared.")}
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setMessage("");
                  void load();
                }}
              >
                {l("重新读取", "Reload")}
              </Button>
            </div>
          )}
          {screen.kind === "role" ? (
            <RoleEditor
              role={screen.edit}
              copy={screen.copy}
              busy={!!busy}
              send={send}
              clear={clear}
              binding={{ store: drafts, page: screen, owner }}
              cancel={cancel}
              done={(r) => go({ kind: "profile" }, r.id)}
            />
          ) : screen.kind === "entry" ? (
            <MemoryEditor
              book={book}
              owner={owner}
              entry={screen.entry}
              seed={screen.seed}
              draft={screen.draft}
              send={send}
              busy={!!busy}
              clear={clear}
              binding={{ store: drafts, page: screen, owner }}
              cancel={cancel}
              done={save}
            />
          ) : screen.kind === "extract" ? (
            <>
              <h2 className="text-base font-medium">
                {body?.taskFiles ? l("从任务提炼", "Extract from task") : l("从此文件提炼", "Extract from this file")}
              </h2>
              <SourceLabel source={screen.seed.source} />
              <p
                data-extraction-text
                className="bg-muted/50 max-h-44 overflow-y-auto rounded-lg p-3 leading-6 wrap-anywhere whitespace-pre-wrap"
              >
                {screen.seed.text}
              </p>
              <label className="block space-y-2">
                {l("提炼给", "For")}
                <select
                  className={field}
                  data-extract-owner
                  value={owner ?? ""}
                  disabled={!!busy}
                  onChange={(e) => {
                    setInclude(false);
                    setOwner(e.target.value || null);
                  }}
                >
                  <option value="">{l("项目共识", "Project")}</option>
                  {book.roles
                    .filter((r) => r.active)
                    .map((r) => (
                      <option value={r.id} key={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </label>
              {role && <p className={muted}>{role.brief}</p>}
              {body?.taskFiles && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      data-include-list
                      disabled={!!busy}
                      checked={include}
                      className="accent-primary"
                      onChange={(e) => setInclude(e.target.checked)}
                    />
                    {l("附上变更文件名清单", "Include changed paths")} · {body.taskFiles.length}
                  </label>
                  <div className={muted + " max-h-32 overflow-auto whitespace-pre-wrap"}>
                    {body.taskFiles.join("\n")}
                  </div>
                  <p className={muted}>
                    {l(
                      "提炼依据为任务需求。要引用文件说明或原文，请在文件上右键选择「从此文件提炼」。",
                      "Uses the task request. To include a file's reason or contents, choose Extract from this file on that file."
                    )}
                  </p>
                </div>
              )}
              {(body?.before || body?.after) && (
                <label className="flex items-start gap-2">
                  <input
                    className="accent-primary mt-1"
                    data-include-body
                    type="checkbox"
                    disabled={!!busy}
                    checked={include}
                    onChange={(e) => setInclude(e.target.checked)}
                  />
                  {l(
                    "附上该文件当时的前后全文，内容变化时要求复核",
                    "Include both full file versions and check for later changes"
                  )}
                </label>
              )}
              {include && body && !body.taskFiles && (
                <details data-attachment-preview className="bg-muted/50 rounded-lg p-3">
                  <summary className="cursor-pointer">{l("预览附加原文", "Preview attachments")}</summary>
                  {(
                    [
                      ["Before", body.before],
                      ["After", body.after]
                    ] as const
                  ).map(
                    ([label, text]) =>
                      text && (
                        <section key={label}>
                          <h4 className={muted}>{l(label === "Before" ? "修改前" : "修改后", label)}</h4>
                          <pre className="max-h-48 overflow-auto text-xs leading-5 wrap-anywhere whitespace-pre-wrap">
                            {text}
                          </pre>
                        </section>
                      )
                  )}
                </details>
              )}
              {(!sourceSize || sourceSize > 120000) && (
                <p className="text-destructive text-xs">
                  {sourceSize
                    ? l(
                        "内容超过 12 万字，请取消附加原文或手动记录。",
                        "Over 120,000 characters. Remove attachments or write manually."
                      )
                    : l("没有可提炼的内容，请选择原文或手动记录。", "No text. Include the source or write manually.")}
                </p>
              )}
              <p className={muted}>
                {l(
                  "仅发送上方的需求、可见说明、所选角色设定和勾选的附件，生成待审建议。也可手动记录。",
                  "Codex receives this goal, reason, selected profile and checked attachments to propose a lesson for review. You can also write it yourself."
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  data-run-extract
                  disabled={!!busy || !body || !enabled || !sourceSize || sourceSize > 120000}
                  onClick={async () => {
                    const s = screen.seed.source;
                    const location = navigation.current;
                    const next = await send({
                      type: "extract",
                      input: {
                        stamp: body!.stamp,
                        revision: s.revision!,
                        group: s.group!,
                        scope: body?.taskFiles ? "task" : "file",
                        includeFileList: include && !!body?.taskFiles,
                        includeBody: include && !body?.taskFiles,
                        role: role && memoryRef(role)
                      }
                    });
                    const draft = next?.suggestions.find(
                      (d) =>
                        d.source.group === s.group &&
                        d.source.revision === s.revision &&
                        d.source.file === s.file &&
                        d.role === owner
                    );
                    if (draft && navigation.current === location) go({ kind: "entry", draft });
                  }}
                >
                  {busy ? l("提炼中…", "Extracting…") : l("交给 Codex 提炼", "Extract with Codex")}
                </Button>
                {busy ? (
                  <Button size="sm" variant="outline" onClick={() => void send({ type: "cancel" })}>
                    {l("停止", "Stop")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    data-manual-memory
                    variant="outline"
                    onClick={() =>
                      go({ kind: "entry", seed: { ...screen.seed, text: screen.seed.text.slice(0, 2000) } })
                    }
                  >
                    {l("手动记录", "Write manually")}
                  </Button>
                )}
              </div>
            </>
          ) : screen.kind === "preview" ? (
            <>
              <h2 className="text-base font-medium">
                {name} · {l("模拟授权", "Simulate access")}
              </h2>
              <p className={muted}>
                {l(
                  "试选下次需要的内容。这里不会发送资料或创建授权。",
                  "Try a selection here. Nothing is sent or granted."
                )}
              </p>
              <input
                className={field}
                data-memory-goal
                placeholder={l("输入下次要做的事，查看相关排序", "Enter a task to rank results")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <MemoryPicker preview book={book} value={preview} change={setPreview} goal={query} />
              <p className={muted}>
                {l(
                  "已试选 " +
                    (preview?.entries.length ?? 0) +
                    " 条。复制仅含角色名与目标，在新对话中使用后，收到申请时再选择分享内容。",
                  "Tried " +
                    (preview?.entries.length ?? 0) +
                    " entries. Only the name and goal are copied. Choose what to share when the request arrives."
                )}
              </p>
              <p className="bg-muted/50 rounded-lg p-3 wrap-anywhere" data-memory-prompt>
                {prompt}
              </p>
              <Button
                size="sm"
                onClick={async () => {
                  await exportIpc.copyTextToClipboard(prompt);
                  toast.success(l("已复制请求，未包含记忆内容", "Copied request without memory contents"));
                }}
              >
                {l("复制角色请求", "Copy role request")}
              </Button>
            </>
          ) : screen.kind === "profile" && role ? (
            <>
              <div className="flex items-center gap-2">
                <h2 className="flex-1 text-base font-medium wrap-anywhere">{role.name}</h2>
                {roleMenu(role)}
              </div>
              <p className={muted}>
                {role.active
                  ? l("角色设定 · 不附带文件权限", "Profile · no file permissions")
                  : l("角色已停用", "Role disabled")}
              </p>
              <p className="leading-7 wrap-anywhere whitespace-pre-wrap">{role.brief}</p>
              <Button variant="outline" size="sm" onClick={() => go({ kind: "role", edit: role })}>
                {l("编辑角色", "Edit profile")}
              </Button>
            </>
          ) : entry && selected ? (
            <article key={entry.id} className="space-y-4" data-memory-detail={entry.id}>
              <div className="flex items-center gap-2">
                <span className={muted + " flex-1"}>
                  {label(entry)} · {entry.portable ? l("随项目", "Workspace") : l("仅本机", "Local only")} · v
                  {entry.versions.length}
                </span>
                <MoreMenu label={more}>{entryActions(entry)}</MoreMenu>
              </div>
              <h2 className="text-lg font-medium wrap-anywhere">{selected.title}</h2>
              <p className="text-[15px] leading-7 wrap-anywhere whitespace-pre-wrap">{selected.text}</p>
              {entry.stale && (
                <p className="text-destructive text-sm">
                  {entry.conflict
                    ? l(
                        "收到反证，已暂停共享。请在待确认中对照，忽略建议可保留原结论。",
                        "Sharing paused. Review the counterevidence or dismiss the suggestion to keep this statement."
                      )
                    : l(
                        "共识或来源有变化，复核前不会提供给新对话。",
                        "Source or agreement changed. Sharing paused until reviewed."
                      )}
                </p>
              )}
              {selected.dependency && (
                <p className={muted}>
                  {l("依据的共识", "Depends on")} ·{" "}
                  {book.entries.find((x) => x.id === selected.dependency?.id)?.versions.at(-1)?.title ??
                    l("已移除", "Removed")}
                </p>
              )}
              <div className="border-divider space-y-1 border-t pt-3">
                <p className={muted}>{new Date(selected.created).toLocaleString()}</p>
                {selected.sources.map((s, i) => (
                  <SourceLabel key={i} source={s} open={onOpen} />
                ))}
              </div>
              {entry.versions.length > 1 && (
                <details className="border-divider border-t pt-3">
                  <summary className="cursor-pointer text-sm" data-old-memory>
                    {l("历史版本", "Previous versions")} · {entry.versions.length - 1}
                  </summary>
                  {entry.versions
                    .slice(0, -1)
                    .map((v, index) => (
                      <div className="my-4 space-y-2" key={index}>
                        <p className={muted}>
                          v{index + 1} · {new Date(v.created).toLocaleString()} · {v.title}
                        </p>
                        <p className="leading-6 wrap-anywhere whitespace-pre-wrap">{v.text}</p>
                        <Button
                          variant="outline"
                          size="xs"
                          data-restore-memory
                          disabled={!!busy}
                          onClick={() => void send({ type: "restore", base: memoryRef(entry), index })}
                        >
                          {l("恢复为新版本", "Restore as new version")}
                        </Button>
                      </div>
                    ))
                    .reverse()}
                </details>
              )}
            </article>
          ) : (
            <div className="my-12 space-y-3 text-center">
              <BookMarked className="text-muted-foreground mx-auto size-7" />
              <h2 className="text-base font-medium">{name}</h2>
              <p className={muted}>
                {role
                  ? role.brief
                  : l(
                      "保存下次协作仍然有用的决定。角色经验单独记录。",
                      "Keep project decisions here. Each role can keep its own lessons."
                    )}
              </p>
              {enabled && (
                <Button size="sm" variant="outline" onClick={() => go({ kind: "entry" })}>
                  {newEntry}
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
    </VersionColumns>
  );
}
