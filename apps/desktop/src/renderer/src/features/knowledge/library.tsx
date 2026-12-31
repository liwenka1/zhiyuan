import { ActionHint } from "@/components/app/action-hint";
import { ItemMenu, MoreMenu } from "@/components/app/item-menu";
import { RecordItems, LibraryItems } from "./record-menu";
import { useKnowledge } from "./navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen,
  Files,
  MessageCircleQuestion,
  FilePlus2,
  RefreshCw,
  Search,
  ListChecks,
  ChevronRight,
  CircleAlert,
  X,
  LoaderCircle,
  ArrowUpRight,
  Square
} from "lucide-react";
import type { KnowledgeMatches, KnowledgeQuery, TopicInfo, SourceInfo } from "@shared/knowledge";
import { Button, IconButton } from "@/components/ui/button";
import { DelayedProgress } from "@/components/ui/delayed-progress";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { cn } from "@/lib/utils";
import { nameOf } from "./context";

export function useMatches({ query, file, offset, loc }: KnowledgeQuery, enabled: boolean, across = false) {
  const { state, active, setError } = useKnowledge();
  const library = across ? "all" : state.library;
  const [data, set] = useState<KnowledgeMatches>();
  useEffect(() => {
    if (!enabled || !active || !library) return;
    let alive = true;
    const read = async () => {
      const empty = { hits: [], total: 0, start: offset ?? 0 };
      try {
        const r = await window.api.collaboration.knowledgeSearch({ library, query, file, offset, loc });
        if (!alive) return;
        if (!r.ok) setError(r.error.message);
        set(r.ok ? r.value : empty);
      } catch {
        if (!alive) return;
        setError("Read failed");
        set(empty);
      }
    };
    const timer = setTimeout(read, query && !offset ? 180 : 0);
    return () => {
      clearTimeout(timer);
      alive = false;
    };
  }, [state, active, setError, library, enabled, query, file, offset, loc]);
  return data;
}

export function status(item: SourceInfo | TopicInfo, l: (zh: string, en: string) => string) {
  switch (item.state) {
    case "new":
      return l("未整理", "Not organized");
    case "missing":
      return l("文件缺失", "Missing");
    case "unreadable":
      return l("未提取到正文", "No readable text");
    case "large":
      return l("内容过大", "Too large");
    case "changed":
      return l("有新内容", "Changed");
    case "stale":
      return l("来源有变", "Outdated");
    case "edited":
      return l("手动有改动", "Edited");
    case "current":
      return l("已整理", "Up to date");
  }
}
function RecordRow({
  type,
  id,
  label,
  detail,
  warn = false,
  owners,
  loc
}: {
  type: "draft" | "topic" | "source";
  id: string;
  label: string;
  detail: string;
  warn?: boolean;
  owners?: string[];
  loc?: string;
}) {
  const { page, show, choose, state, all } = useKnowledge();
  const libs = state.libraries.filter((lib) => owners?.includes(lib.id));
  const next = type === "draft" ? ({ kind: type, id } as const) : ({ kind: type, file: id, loc } as const);
  const select = (id?: string) => (id && id !== state.library ? void choose(id, next, true) : show(next));
  const selected = type === page.kind && (page.kind === "draft" ? id === page.id : "file" in page && page.file === id);
  return (
    <div>
      <ItemMenu items={<RecordItems type={type} id={id} owners={owners} select={select} />}>
        <button
          type="button"
          data-kb-row={type}
          data-id={id}
          title={[id, libs.map((lib) => lib.name).join(" · "), detail].join("\n")}
          aria-current={selected || undefined}
          onClick={() => select(owners?.includes(state.library) ? state.library : libs[0]?.id)}
          className={cn(
            "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-2.5 text-left",
            selected ? "bg-selection" : "hover:bg-row-hover"
          )}
        >
          {type === "source" ? (
            <span className="mt-0.5 shrink-0">
              <WorkspaceFileIcon id={id} />
            </span>
          ) : type === "draft" ? (
            <ListChecks className="text-primary mt-0.5 size-4 shrink-0" />
          ) : (
            <BookOpen className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            {all && libs.length === 1 && (
              <span className="text-primary mb-0.5 block truncate text-xs">{libs[0].name}</span>
            )}
            <span className="line-clamp-2 text-sm leading-5 wrap-anywhere">{label}</span>
            <span
              className={cn(
                "mt-1 line-clamp-2 text-xs leading-4 wrap-anywhere",
                warn ? "text-destructive" : "text-muted-foreground"
              )}
            >
              {detail}
            </span>
          </span>
        </button>
      </ItemMenu>
      {all && libs.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-1 pl-8">
          {libs.map((lib) => (
            <button
              className="bg-primary/5 hover:bg-primary/10 text-primary aria-pressed:bg-selection max-w-full cursor-pointer truncate rounded px-1.5 py-1 text-xs aria-pressed:font-semibold"
              aria-pressed={selected && state.library === lib.id}
              data-kb-membership={lib.id}
              type="button"
              key={lib.id}
              onClick={() => select(lib.id)}
            >
              {lib.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Results({ query }: { query: string }) {
  const { l, form, state, all, choose, show, page } = useKnowledge();
  const [offset, setOffset] = useState(0);
  const data = useMatches({ query, offset }, true, all);
  const heading = useRef<HTMLDivElement>(null);
  const paging = data && data.start !== offset;
  useLayoutEffect(() => {
    const viewport = heading.current?.parentElement;
    if (viewport) viewport.scrollTop = 0;
  }, [data?.start]);
  const files = new Set<string>();
  const groups = new Map<string, KnowledgeMatches["hits"]>();
  for (const hit of data?.hits ?? []) {
    const group = groups.get(hit.file) ?? [];
    group.push(hit);
    groups.set(hit.file, group);
    if (hit.kind === "source") files.add(hit.file);
    else for (const s of state.topics.find((t) => t.file === hit.file)?.sources ?? []) files.add(s.file);
  }
  return (
    <>
      {!all && files.size > 0 && (
        <Button
          variant="outline"
          size="sm"
          disabled={paging}
          className="mb-2 w-full"
          onClick={() => form(true, [...files].slice(0, 16), undefined, query)}
        >
          <MessageCircleQuestion />
          {l("基于结果提问", "Ask about results")}
        </Button>
      )}
      <div ref={heading} data-kb-results className="text-muted-foreground px-2 py-1.5 text-xs" aria-live="polite">
        {!data ? (
          <DelayedProgress label={l("正在搜索…", "Searching…")} />
        ) : data.total ? (
          <>
            {data.total} {l("处匹配", "matches")}
          </>
        ) : (
          l("未找到匹配项，试试其他关键词。", "No matches. Try another keyword.")
        )}
      </div>
      {[...groups].map(([file, hits]) => {
        const { kind, libraries } = hits[0];
        const first = hits.find((hit) => hit.loc && hit.loc !== "L1") ?? hits.find((hit) => hit.loc) ?? hits[0];
        const stale = state.topics.some((t) => t.file === file && t.state === "stale");
        return (
          <div key={file} className="mb-1">
            <RecordRow
              owners={libraries}
              type={kind}
              id={file}
              loc={first.loc}
              warn={stale}
              label={nameOf(file)}
              detail={[stale ? l("来源有变", "Outdated") : null, first.loc, first.text].filter(Boolean).join(" · ")}
            />
            {hits.length > 1 && (
              <details className="text-muted-foreground ml-7 text-xs">
                <summary data-kb-occurrences className="hover:text-primary cursor-pointer py-1">
                  {hits.length}
                  {l(" 处匹配", " matches")}
                </summary>
                {hits.map(({ loc, text }, index) => {
                  const active = page.kind === kind && page.file === file && page.loc === loc;
                  const next = { kind, file, loc };
                  const owner = libraries?.includes(state.library) ? state.library : libraries?.[0];
                  return (
                    <button
                      type="button"
                      key={index}
                      data-kb-occurrence={loc}
                      onClick={() => (owner && owner !== state.library ? void choose(owner, next, true) : show(next))}
                      title={text}
                      className={cn(
                        "block w-full cursor-pointer rounded-sm p-1.5 text-left leading-5",
                        active ? "bg-selection text-primary" : "hover:bg-row-hover"
                      )}
                    >
                      <span className="line-clamp-2 wrap-anywhere">
                        {loc ? loc + " · " : ""}
                        {text}
                      </span>
                    </button>
                  );
                })}
              </details>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap justify-between">
        {offset > 0 && (
          <Button
            size="xs"
            variant="ghost"
            data-kb-page="prev"
            disabled={paging}
            onClick={() => setOffset(offset - 50)}
          >
            {l("上一页", "Previous")}
          </Button>
        )}
        {data && data.total > offset + 50 && (
          <Button
            size="xs"
            variant="ghost"
            data-kb-page="next"
            disabled={paging}
            onClick={() => setOffset(offset + 50)}
          >
            {l("下一页", "Next")}
          </Button>
        )}
      </div>
    </>
  );
}

function AcrossLibraries() {
  const { state, l, tab } = useKnowledge();
  const sources = new Map<string, string[]>();
  for (const lib of state.libraries) for (const f of lib.files) sources.set(f, [...(sources.get(f) ?? []), lib.id]);
  const rows =
    tab === "sources"
      ? [...sources].map(([file, ids]) => (
          <RecordRow key={file} id={file} type="source" owners={ids} label={nameOf(file)} detail={file} />
        ))
      : state.libraries.flatMap((lib) =>
          lib.topics.map((t) => (
            <RecordRow
              key={lib.id + t.file}
              type="topic"
              id={t.file}
              owners={[lib.id]}
              label={nameOf(t.file)}
              detail={t.sources.length + l(" 份来源", " sources")}
            />
          ))
        );
  return rows.length ? (
    <>{rows}</>
  ) : (
    <p className="text-muted-foreground p-2 text-xs">
      {l("请先选择知识库添加来源或整理主题。", "Choose a library to add sources or create topics.")}
    </p>
  );
}

export function Library() {
  const { state, library, all, l, tab, setTab, form, show, send, query, setQuery } = useKnowledge();
  const { sources, topics, drafts } = state;
  const search = useRef<HTMLInputElement>(null);
  const placeholder = all ? l("跨库搜索主题和原文", "Search all libraries") : l("搜索主题和原文", "Search library");
  const term = query.trim();
  const care = topics.filter((t) => t.state !== "current");
  const todo = sources.filter((s) => s.state !== "current" || s.sameAs);
  const folders = [
    ["topics", l("主题", "Topics")],
    ["sources", l("来源", "Sources")],
    ["care", l("维护", "Check")]
  ] as const;
  const add = () => show({ kind: "pick" });
  return (
    <div data-kb-list className="@container flex h-full min-h-0 flex-col text-sm">
      <header className="flex h-12 shrink-0 items-center gap-1 px-3">
        <button
          type="button"
          className="mr-auto cursor-pointer truncate font-medium"
          onClick={() => {
            setQuery("");
            show({ kind: "start" });
          }}
        >
          {all ? l("全部知识库", "All libraries") : library?.name}
        </button>
        {all && (
          <ActionHint>
            <IconButton
              aria-label={l("检查更新", "Check for changes")}
              data-kb-refresh
              onClick={() => void send({ type: "list" })}
            >
              <RefreshCw />
            </IconButton>
          </ActionHint>
        )}
        {!all && (
          <ActionHint>
            <IconButton aria-label={l("添加来源", "Add sources")} data-kb-pick onClick={add}>
              <FilePlus2 />
            </IconButton>
          </ActionHint>
        )}
        {!all && library && (
          <MoreMenu label={l("知识库操作", "Library actions")}>
            <LibraryItems library={library} toolbar />
          </MoreMenu>
        )}
      </header>
      <div className="bg-muted/60 text-muted-foreground focus-within:ring-ring mx-3 flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 focus-within:ring-1">
        <Search aria-hidden className="size-3.5 shrink-0" />
        <input
          ref={search}
          type="search"
          maxLength={500}
          data-kb-search
          value={query}
          aria-label={placeholder}
          placeholder={placeholder}
          className="text-foreground h-full min-w-0 flex-1 text-[13px] text-ellipsis outline-none [&::-webkit-search-cancel-button]:hidden"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
        {query && (
          <IconButton
            size="icon-xs"
            data-clear-kb-search
            aria-label={l("清空搜索", "Clear search")}
            onClick={() => {
              setQuery("");
              search.current?.focus();
            }}
          >
            <X />
          </IconButton>
        )}
      </div>
      <div className="border-divider mx-3 my-2 flex flex-wrap justify-between border-b">
        {folders
          .filter(([id]) => !all || id !== "care")
          .map(([id, text]) => (
            <button
              type="button"
              key={id}
              data-kb-tab={id}
              aria-pressed={tab === id && !term}
              className={cn(
                "cursor-pointer border-b-2 px-1 py-1.5 text-xs @min-[225px]:px-2 @min-[250px]:text-sm",
                tab === id && !term
                  ? "border-primary text-primary font-medium"
                  : "text-muted-foreground hover:text-foreground border-transparent"
              )}
              onClick={() => {
                setTab(id);
                setQuery("");
              }}
            >
              {text}
              {id === "care" && care.length + todo.length > 0 && (
                <span className="bg-primary ml-1 inline-block size-1.5 rounded-full align-middle" />
              )}
            </button>
          ))}
      </div>
      <div
        key={JSON.stringify([all ? "all" : state.library, tab, term])}
        className="min-h-0 flex-1 overflow-auto px-2 pb-3"
      >
        {term ? (
          <Results query={term} />
        ) : all ? (
          <AcrossLibraries />
        ) : (
          <>
            {drafts.length > 0 && (
              <div className="border-divider mb-2 border-b pb-2">
                <p className="text-primary px-2 py-1 text-xs font-medium">
                  {l("待审阅", "Review")} · {drafts.length}
                </p>
                {drafts.map((d) => (
                  <RecordRow
                    key={d.id}
                    id={d.id}
                    type="draft"
                    label={nameOf(d.file)}
                    warn={d.conflict}
                    detail={
                      d.conflict
                        ? l("版本有变，请重新整理", "Conflict · run again")
                        : d.question
                          ? l("问答", "Answer")
                          : d.before === null
                            ? l("新增主题", "New topic")
                            : l("更新主题", "Update")
                    }
                  />
                ))}
              </div>
            )}
            {tab === "care" && (
              <p className="text-muted-foreground px-2 py-1 text-xs">
                {care.length + todo.length ? l("需要关注", "Needs attention") : l("暂无待维护项", "Up to date")}
              </p>
            )}
            {(tab === "topics" ? topics : tab === "care" ? care : []).map((t) => (
              <RecordRow
                key={t.file}
                id={t.file}
                label={nameOf(t.file)}
                type="topic"
                warn={t.state === "stale" || t.state === "missing"}
                detail={
                  t.state === "current"
                    ? t.sources.length + l(" 份来源", " sources") + " · " + new Date(t.updated).toLocaleDateString()
                    : status(t, l)
                }
              />
            ))}
            {(tab === "sources" ? sources : tab === "care" ? todo : []).map((s) => (
              <RecordRow
                key={s.file}
                id={s.file}
                label={nameOf(s.file)}
                type="source"
                warn={!s.version}
                detail={[
                  s.sameAs ? l("内容重复", "Duplicate") : null,
                  status(s, l),
                  s.file.slice(0, s.file.lastIndexOf("/") + 1)
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
            {((tab === "topics" && !topics.length) || (tab === "sources" && !sources.length)) && (
              <button
                type="button"
                className="text-muted-foreground hover:text-primary flex w-full cursor-pointer items-center justify-between gap-1 px-2 py-3 text-left text-xs"
                onClick={() => (sources.length ? form() : add())}
              >
                {sources.length ? l("整理第一个主题", "Create a topic") : l("添加第一份来源", "Add your first source")}
                <ChevronRight className="size-3.5 shrink-0" />
              </button>
            )}
          </>
        )}
      </div>
      {!all && (
        <div className="border-divider flex shrink-0 flex-wrap gap-1 border-t p-2">
          <Button
            variant="ghost"
            className="flex-1"
            data-kb-compose
            size="sm"
            onClick={() => (sources.length ? form() : add())}
          >
            <Files />
            {l("整理", "Organize")}
          </Button>
          <Button
            variant="ghost"
            className="flex-1"
            data-kb-ask
            size="sm"
            disabled={!sources.length}
            onClick={() => form(true, [])}
          >
            <MessageCircleQuestion />
            {l("提问", "Ask")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function Progress() {
  const { l, send, state, error, setError, indexing } = useKnowledge();
  const { running } = state;
  const issue = error || state.error;
  if (running)
    return (
      <div role="status" data-kb-running className="bg-primary/5 flex flex-wrap items-center gap-2 px-4 py-2 text-xs">
        <LoaderCircle className="text-primary size-4 animate-spin" />
        <span className="min-w-0 flex-1 truncate">
          {running.step === "preparing"
            ? l("核对文件版本", "Checking files")
            : running.step === "reading"
              ? l("Codex 正在读取来源", "Codex is reading sources")
              : l("Codex 正在生成草稿", "Codex is drafting")}{" "}
          · {running.files.length}
        </span>
        {running.thread && (
          <Button variant="ghost" size="xs" onClick={() => void send({ type: "open", thread: running.thread! })}>
            Codex
            <ArrowUpRight />
          </Button>
        )}
        <Button variant="outline" size="xs" data-kb-stop onClick={() => void send({ type: "stop" })}>
          <Square />
          {l("停止", "Stop")}
        </Button>
      </div>
    );
  if (!issue && indexing)
    return (
      <div role="status" className="text-muted-foreground flex items-center gap-2 px-4 py-2 text-xs">
        <LoaderCircle className="size-3.5 animate-spin" />
        {l("正在本机核对资料和索引…", "Checking sources and indexing locally…")}
      </div>
    );
  if (!issue) return null;
  const hint = () => {
    switch (issue) {
      case "Login required":
      case "Local client not found":
        return l("请安装并登录 Codex，然后重试。", "Install and sign in to Codex, then retry.");
      case "Client failed":
      case "Timeout":
        return l("Codex 未完成。请检查登录和连接后重试。", "Codex did not finish. Check sign-in and connection.");
      case "Batch too large":
      case "Incomplete sources":
        return l("资料超出本轮读取范围，请减少来源后重试。", "Reduce the source selection and retry.");
      case "Unverified citation":
      case "Invalid response":
        return l("未能核实引用或结果格式，请重新整理。", "Could not verify the response or its quotes. Try again.");
      case "Different contents":
        return l(
          "内容与已收录的原件不同。请作为新来源添加并重新整理。",
          "Content differs. Add as a new source and run an update."
        );
      case "Source changed":
      case "Topic changed":
        return l("文件版本已变，请刷新后重新整理。", "A file changed. Refresh and try again.");
      case "Library unavailable":
        return l("知识库已被移除，请重新选择。", "Library removed. Select another library.");
      case "Duplicate library name":
        return l("已存在同名知识库。", "Name already in use.");
      case "Storage full":
        return l("记录已满，请清理不再需要的草稿或主题。", "Remove unused drafts or topics to free space.");
      default:
        return l("操作没有完成，请检查资料、路径和文件版本。", "Check selected sources, paths and file revisions.");
    }
  };
  return (
    <div
      data-kb-error
      role="alert"
      className="bg-destructive/5 text-destructive flex items-center gap-2 px-4 py-2 text-xs"
    >
      <CircleAlert className="size-4 shrink-0" />
      <span className="flex-1">{hint()}</span>
      <IconButton
        aria-label={l("关闭", "Dismiss")}
        onClick={() => {
          setError("");
          void send({ type: "dismiss" });
        }}
      >
        <X />
      </IconButton>
    </div>
  );
}
