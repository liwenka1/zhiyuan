import { Reader } from "./reader";
import { useKnowledge } from "./navigation";
import { useRef, useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  ArrowUpRight,
  BookPlus,
  Check,
  RotateCw,
  MessageCircleQuestion,
  ChevronRight,
  Search,
  ListChecks,
  Files,
  Plus,
  ArrowLeft
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { Comparison } from "../versions/comparison";
import { type Topic, type TopicInfo, type KnowledgeDraft } from "@shared/knowledge";
import { nameOf, type Page } from "./context";
import { useMatches, status, Progress } from "./library";

const linkClass =
  "hover:bg-row-hover flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-md p-2 text-left text-sm wrap-anywhere";
function Header({ title, children }: { title: string; children?: ReactNode }) {
  const { l, origin, back } = useKnowledge();
  return (
    <div className="border-divider flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
      <Button
        size="icon-compact"
        variant="ghost"
        aria-label={origin ? l("返回", "Back") : l("知识库概览", "Library overview")}
        data-kb-back
        onClick={back}
      >
        <ArrowLeft />
      </Button>
      <span title={title} className="min-w-20 flex-1 truncate text-sm font-medium">
        {title}
      </span>
      {children}
    </div>
  );
}

function Overview() {
  const { l, state, library, form, show, setTab } = useKnowledge();
  const { sources, topics, drafts } = state;
  const unprocessed = sources.filter((s) => s.version && s.state !== "current");
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[8%] py-12">
      <div className="mx-auto max-w-xl">
        <BookOpen className="text-primary mb-5 size-8" strokeWidth={1.6} />
        <h1 className="mb-2 text-xl font-semibold wrap-anywhere">{library?.name}</h1>
        <p className="text-muted-foreground text-sm leading-6">
          {sources.length
            ? l(
                "已加入 " +
                  sources.length +
                  " 份资料，整理为 " +
                  topics.length +
                  " 个主题。原文与主题都可以在左侧搜索。",
                sources.length +
                  " sources · " +
                  topics.length +
                  " topics. Search both original text and topics on the left."
              )
            : l(
                "选择笔记、PDF、Word 或表格。加入后即可本地搜索，也可以请 Codex 整理出附有出处的主题页。",
                "Select notes, PDFs, Word files or tables to search locally. Ask Codex to turn sources into topics with citations."
              )}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button
            data-kb-add-source
            size="sm"
            variant={sources.length ? "outline" : "default"}
            onClick={() => show({ kind: "pick" })}
          >
            <BookPlus />
            {l("添加来源", "Add sources")}
          </Button>
          {sources.length > 0 && (
            <>
              <Button size="sm" onClick={() => form()}>
                <Files />
                {l("整理主题", "Create topic")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => form(true, [])}>
                <MessageCircleQuestion />
                {l("基于资料提问", "Ask a question")}
              </Button>
            </>
          )}
        </div>
        {drafts.length > 0 && (
          <div className="border-divider mt-8 border-t pt-4">
            {drafts.map((d) => (
              <button className={linkClass} key={d.id} onClick={() => show({ kind: "draft", id: d.id })}>
                <ListChecks className="text-primary size-4" />
                {l("查看草稿", "Review")} · {nameOf(d.file)}
              </button>
            ))}
          </div>
        )}
        {topics.some((t) => t.state !== "current") && (
          <button
            className={linkClass + " mt-5"}
            onClick={() => {
              setTab("care");
              const t = topics.find((t) => t.state !== "current");
              if (t) show({ kind: "topic", file: t.file });
            }}
          >
            <RotateCw className="size-4" />
            {l("检查有变化的主题", "Inspect changed topics")}
            <ChevronRight className="ml-auto size-4" />
          </button>
        )}
        {unprocessed.length > 0 && (
          <p className="text-muted-foreground mt-4 text-xs">
            {l(
              "有 " + unprocessed.length + " 份新增或变更的资料可整理。",
              unprocessed.length + " new or changed sources available."
            )}
          </p>
        )}
      </div>
    </div>
  );
}

function Checklist({
  files,
  selected,
  set,
  blocked = []
}: {
  files: string[];
  selected: string[];
  set: (s: string[]) => void;
  blocked?: string[];
}) {
  const [filter, search] = useState("");
  const { l, state, page } = useKnowledge();
  const visible = files.filter((f) => f.toLowerCase().includes(filter.trim().toLowerCase()));
  const all = visible.filter((f) => !blocked.includes(f));
  return (
    <>
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
        <label className="bg-muted/60 focus-within:ring-ring flex min-w-24 flex-1 items-center gap-2 rounded-md px-2 py-2 focus-within:ring-1">
          <Search className="text-muted-foreground size-3.5 shrink-0" />
          <input
            value={filter}
            className="min-w-0 flex-1 outline-none"
            placeholder={l("筛选路径", "Filter paths")}
            type="search"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <Button
          variant="ghost"
          size="xs"
          disabled={!all.length}
          onClick={() => set([...new Set([...selected, ...all])])}
        >
          {l("全选", "Select all")}
        </Button>
        <Button variant="ghost" size="xs" disabled={!selected.length} onClick={() => set([])}>
          {l("清空", "Clear")}
        </Button>
      </div>
      <div className="border-divider max-h-[36vh] min-h-16 overflow-auto rounded-md border p-1">
        {visible.map((f) => (
          <label
            key={f}
            className="hover:bg-row-hover has-checked:bg-primary/5 flex cursor-pointer items-start gap-2 rounded-sm px-2 py-2 text-[13px] wrap-anywhere has-disabled:opacity-50"
          >
            <input
              data-kb-check={f}
              className="accent-primary mt-0.5 shrink-0"
              type="checkbox"
              disabled={blocked.includes(f)}
              checked={selected.includes(f)}
              onChange={(e) => set(e.target.checked ? [...selected, f] : selected.filter((s) => s !== f))}
            />
            <span className="shrink-0">
              <WorkspaceFileIcon id={f} />
            </span>
            <span className="min-w-0 flex-1">
              {f}
              {page.kind === "pick" && state.libraries.some((lib) => lib.files.includes(f)) && (
                <span className="text-primary block text-xs">
                  {l("复用自 ", "Reuse from ") +
                    state.libraries
                      .filter((lib) => lib.files.includes(f))
                      .map((lib) => lib.name)
                      .join(" · ")}
                </span>
              )}
            </span>
            {blocked.includes(f) && <span className="text-muted-foreground text-xs">{l("不可读", "Unavailable")}</span>}
          </label>
        ))}
        {!visible.length && (
          <p className="text-muted-foreground p-3 text-sm">{l("暂无匹配的文件", "No matching files")}</p>
        )}
      </div>
    </>
  );
}

function Pick() {
  const { l, candidates, state, pick, busy, page } = useKnowledge();
  const [files, set] = useState<string[]>([]);
  const [reuse, setReuse] = useState(false);
  const reused = new Set(state.libraries.flatMap((lib) => lib.files));
  const available = candidates.filter((f) => !state.sources.some((s) => s.file === f) && (!reuse || reused.has(f)));
  return (
    <>
      <Header title={l("添加来源", "Add sources")} />
      <div className="min-h-0 flex-1 overflow-auto px-[6%] py-6">
        <div className="mx-auto max-w-2xl space-y-3">
          <p className="text-muted-foreground text-sm leading-6">
            {l(
              "仅在本机建立索引。不会移动或修改原件，Wiki 目录不会重复收录。",
              "Index locally without moving originals. The Wiki folder is excluded."
            )}
          </p>
          {state.libraries.length > 1 && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-kb-reuse
                className="accent-primary"
                checked={reuse}
                onChange={(e) => setReuse(e.target.checked)}
              />
              {l("只看其他库已收录的资料", "Only sources in other libraries")}
            </label>
          )}
          <Checklist files={available} selected={files} set={set} />
          <div className="flex justify-end">
            <Button
              size="sm"
              data-kb-import
              disabled={!files.length || busy || state.sources.length + files.length > 500}
              onClick={() => pick(files, page.kind === "pick" ? page.resume : undefined)}
            >
              <Plus />
              {l("加入知识库", "Add to library")} · {files.length}
            </Button>
          </div>
          {state.sources.length + files.length > 500 && (
            <p className="text-destructive text-xs">
              {l("每个知识库最多 500 份来源。", "Maximum 500 sources per library.")}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function Compose({ options }: { options: Extract<Page, { kind: "form" }> }) {
  const { l, send, state, busy, form, show } = useKnowledge();
  const { question, update } = options;
  const topic = state.topics.find((t) => t.file === update);
  const [purpose, write] = useState(
    options.prompt ??
      (question
        ? ""
        : update
          ? l(
              "根据最新来源更新主题，保留人工补充，标明冲突。",
              "Update from the latest sources, preserving manual additions and noting conflicts."
            )
          : l(
              "整理为主题笔记，提炼共识、关键事实和未决问题，标明出处。",
              "Synthesize key facts, agreements, open questions and citations."
            ))
  );
  const [selection, set] = useState(options.files);
  const [split, setSplit] = useState(options.split ?? false);
  const [attach, setAttach] = useState(false);
  const [submitted, setSubmitted] = useState<string[]>();
  const response = submitted && state.drafts.find((d) => !submitted.includes(d.id) && d.purpose === purpose.trim());
  const chosen = state.sources.filter((s) => selection.includes(s.file) && s.version);
  const confirmed = question
    ? state.topics
        .filter(
          (t) =>
            t.state === "current" &&
            t.sources.every((s) => chosen.some((c) => c.file === s.file && c.version === s.version))
        )
        .slice(0, 4)
    : [];
  const includePrevious = !!topic?.content && topic.sources.every((s) => chosen.some((c) => c.file === s.file));
  const sendable =
    !!chosen.length && chosen.length <= 16 && purpose.trim() && (!update || topic) && !busy && !state.running;
  const submit = async () => {
    if (!sendable) return;
    const previous = state.drafts.map((d) => d.id);
    const result = await send({
      type: "start",
      job: {
        purpose: purpose.trim(),
        includePrevious,
        split,
        references: attach && question ? confirmed.map((t) => ({ file: t.file, content: t.content! })) : undefined,
        question,
        files: chosen.map(({ file, version }) => ({ file, version })),
        update: topic ? { file: topic.file, content: topic.content } : undefined
      }
    });
    if (result) setSubmitted(previous);
  };
  return (
    <>
      <Header
        title={
          question
            ? l("基于资料提问", "Ask about sources")
            : topic
              ? l("更新主题", "Update topic")
              : l("整理主题", "Create topic")
        }
      >
        {!topic && (
          <Button variant="ghost" size="xs" onClick={() => form(!question, selection)}>
            {question ? l("改为整理主题", "Create topic") : l("改为提问", "Ask a question")}
          </Button>
        )}
      </Header>
      <div className="min-h-0 flex-1 overflow-auto px-[6%] py-5">
        <div className="mx-auto max-w-2xl space-y-4">
          {response && (
            <Button data-kb-view-result className="w-full" onClick={() => show({ kind: "draft", id: response.id })}>
              <ListChecks />
              {l("结果已就绪，查看草稿", "Result ready · review draft")}
            </Button>
          )}
          {topic && (
            <div className="bg-muted/50 rounded-md p-3 text-sm wrap-anywhere">
              <b>{topic.file}</b>
              <p className="text-muted-foreground mt-1 text-xs">
                {topic.content === null
                  ? l("主题文件已缺失，将按所选资料重新建立。", "The missing topic will be rebuilt.")
                  : !includePrevious
                    ? l(
                        "部分旧来源未勾选。仅用本次选择重新构建，不发送旧稿，保存前可对照。",
                        "Missing an original source. Rebuild from the selection without sending the old topic. Review before saving."
                      )
                    : l(
                        "会同时发送这篇主题的当前全文，包含手动编辑。",
                        "Includes the full current topic with any manual edits."
                      )}
              </p>
              {topic.content !== null && (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer">{l("核对全文", "Review text")}</summary>
                  <div className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap">{topic.content}</div>
                </details>
              )}
            </div>
          )}
          <label className="block text-sm font-medium">
            {question ? l("想查清什么？", "Question") : l("整理要求", "Instructions")}
            <textarea
              className="border-border focus:border-primary mt-2 block min-h-20 w-full resize-y rounded-md border p-3 text-sm leading-5 font-normal outline-none"
              placeholder={l("请输入问题", "Ask a question")}
              data-kb-purpose
              maxLength={2000}
              value={purpose}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div>
            <h3 className="mb-2 text-sm font-medium">
              {l("本轮来源", "Selected sources")} · {chosen.length} / 16
            </h3>
            <Checklist
              files={state.sources.map((s) => s.file)}
              blocked={state.sources.filter((s) => !s.version).map((s) => s.file)}
              selected={chosen.map((s) => s.file)}
              set={set}
            />
            {chosen.length > 16 && (
              <p className="text-destructive mt-2 text-xs">
                {l("请缩小本次范围至 16 份以内。", "Limit each request to 16 sources.")}
              </p>
            )}
          </div>
          {!question && !topic && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-kb-split
                className="accent-primary"
                checked={split}
                onChange={(e) => setSplit(e.target.checked)}
              />
              {l("按内容拆分主题，最多四篇", "Split into up to four topics")}
            </label>
          )}
          {confirmed.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                data-kb-include
                className="accent-primary mt-1"
                checked={attach}
                onChange={(e) => setAttach(e.target.checked)}
              />
              <span>
                {l("同时参考以下已确认主题", "Also reference these approved topics")}
                <span className="text-muted-foreground mt-1 block text-xs wrap-anywhere">
                  {confirmed.map((t) => nameOf(t.file)).join(" · ")}
                </span>
              </span>
            </label>
          )}
          <p className="text-muted-foreground text-xs leading-5">
            {l(
              "点击后，Codex 将读取所选资料并通过你的账号处理。结果先存为本机草稿，确认后才写入 Wiki 文件夹。",
              "Codex will process the selected material using your account. Review the local draft before saving to Wiki."
            )}
          </p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              data-kb-more-sources
              onClick={() => {
                const resume = { ...options, prompt: purpose, files: selection, split };
                show({ kind: "pick", resume }, resume);
              }}
            >
              <BookPlus />
              {l("添加来源", "Add sources")}
            </Button>
            <Button size="sm" data-kb-submit disabled={!sendable} onClick={() => void submit()}>
              {question ? l("向 Codex 提问", "Ask Codex") : l("交给 Codex 整理", "Organize with Codex")}
              <ArrowUpRight />
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

function Evidence({ topic }: { topic: Topic }) {
  const { l, inspectSource, state } = useKnowledge();
  return (
    <details className="border-divider max-h-[32%] shrink-0 overflow-auto border-t px-5 py-3 text-xs">
      <summary className="text-primary cursor-pointer font-medium">
        {l("核对出处", "Check citations")} · {topic.citations.length}
      </summary>
      {topic.citations.map(({ file, loc, text }, i) => {
        const source = state.sources.find((s) => s.file === file);
        const stale = !source?.version || source.version !== topic.sources.find((s) => s.file === file)?.version;
        return (
          <button
            disabled={!source}
            className={linkClass + " mt-1 flex-col gap-1"}
            key={i}
            data-kb-cite={i}
            onClick={() => inspectSource(file, stale ? undefined : loc)}
          >
            <span className="text-muted-foreground text-xs">
              [{i + 1}] {file} · {loc} {stale && l(" · 原版本", " · earlier revision")}
            </span>
            <span className="line-clamp-3">{text}</span>
          </button>
        );
      })}
      <p className="text-muted-foreground p-2">{l("下列资料共同参与了整理", "All sources used")}</p>
      {topic.sources.map((s) => (
        <p key={s.file} className="mb-2 px-2 wrap-anywhere">
          {s.file} · {s.summary}
        </p>
      ))}
    </details>
  );
}

function Review({ draft: d }: { draft: KnowledgeDraft & { conflict: boolean } }) {
  const { l, form, send, busy, show, setTab, setQuery, edits } = useKnowledge();
  const [editing, setEditing] = useState(d.before !== null || edits.current.has(d.id));
  const [text, setText] = useState(() => edits.current.get(d.id) ?? d.after);
  const [confirm, setConfirm] = useState(false);
  const apply = async () => {
    if (await send({ type: "apply", id: d.id, replacement: text }, d.file)) {
      setQuery("");
      setTab("topics");
      show({ kind: "topic", file: d.file });
    }
  };
  return (
    <>
      <Header title={d.file}>
        <Button size="xs" data-kb-edit-draft variant="outline" onClick={() => setEditing(!editing)}>
          {editing ? l("预览", "Preview") : d.before !== null ? l("对照编辑", "Compare") : l("编辑草稿", "Edit draft")}
        </Button>
        {d.thread && (
          <Button size="xs" variant="ghost" onClick={() => void send({ type: "open", thread: d.thread! })}>
            Codex
            <ArrowUpRight />
          </Button>
        )}
      </Header>
      {d.conflict && (
        <p className="text-destructive px-5 py-2 text-xs" data-kb-conflict>
          {l(
            "来源或目标文件已经变化，已阻止写入。请核对最新材料后重新整理。",
            "A source or target changed. Check current files and run again."
          )}
        </p>
      )}
      {editing ? (
        <Comparison
          editable
          initial={text}
          onChange={(value) => {
            edits.current.set(d.id, value);
            setText(value);
          }}
          before={d.before}
          after={d.after}
          answer={d.question}
          right={d.question ? l("回答", "Answer") : l("待审阅", "Proposed")}
          left={l("现有主题", "Current")}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-[7%] py-5" data-kb-preview>
          <div className="mx-auto max-w-3xl">
            <Reader topic={d} text={text} />
          </div>
        </div>
      )}
      <Evidence topic={d} />
      <footer className="border-divider flex shrink-0 flex-wrap justify-end gap-2 border-t p-3">
        <Button
          variant="ghost"
          size="sm"
          data-kb-reject
          disabled={busy}
          onClick={async () => {
            if (!confirm) {
              setConfirm(true);
              return;
            }
            if (await send({ type: "reject", id: d.id })) show({ kind: "start" });
          }}
        >
          {confirm ? l("确认丢弃", "Confirm discard") : l("丢弃", "Discard")}
        </Button>
        {confirm ? (
          <Button variant="outline" size="sm" onClick={() => setConfirm(false)}>
            {l("取消", "Cancel")}
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                form(
                  d.question,
                  d.sources.map((s) => s.file),
                  d.before === null ? undefined : d.file,
                  d.purpose
                )
              }
            >
              {l("重新整理", "Revise")}
            </Button>
            <Button size="sm" data-kb-apply disabled={busy || d.conflict || !text.trim()} onClick={() => void apply()}>
              <Check />
              {d.before !== null ? l("应用更新", "Apply update") : l("保存为主题", "Save topic")}
            </Button>
          </>
        )}
      </footer>
    </>
  );
}

function TopicPage({ topic: t, loc }: { topic: TopicInfo; loc?: string }) {
  const { l, show, send, form, reveal, state } = useKnowledge();
  const [confirm, setConfirm] = useState(false);
  const files = t.sources.map((s) => s.file);
  const related = state.topics.filter(
    (other) => other.file !== t.file && other.sources.some((s) => files.includes(s.file))
  );
  return (
    <>
      <Header title={t.file}>
        {t.content !== null && (
          <Button size="xs" variant="outline" data-kb-edit onClick={() => reveal(t.file)}>
            {l("打开编辑", "Edit")}
            <ArrowUpRight />
          </Button>
        )}
        <Button size="xs" data-kb-update onClick={() => form(false, files, t.file)}>
          <RotateCw />
          {l("更新主题", "Update")}
        </Button>
      </Header>
      <div className="min-h-0 flex-1 overflow-auto px-[7%] py-6" data-kb-topic>
        <div className="mx-auto max-w-3xl">
          <div className="text-muted-foreground mb-4 flex flex-wrap items-center gap-2 text-xs">
            <span className={t.state !== "current" ? "text-destructive" : ""}>{status(t, l)}</span> ·{" "}
            {new Date(t.updated).toLocaleString()}
            <Button size="xs" variant="ghost" onClick={() => form(true, files)}>
              {l("基于来源提问", "Ask about sources")}
            </Button>
          </div>
          {t.aliases.length > 0 && (
            <p className="text-muted-foreground mb-3 text-xs wrap-anywhere">{t.aliases.join(" · ")}</p>
          )}
          {t.content !== null && <Reader topic={t} text={t.content} loc={loc} />}
          <div className="border-divider mt-6 border-t py-4">
            {related.length > 0 && (
              <h3 className="text-muted-foreground mb-1 text-xs">
                {l("共享来源的主题", "Topics using these sources")}
              </h3>
            )}
            {related.map((s) => (
              <button key={s.file} className={linkClass} onClick={() => show({ kind: "topic", file: s.file })}>
                <BookOpen className="size-4" />
                {nameOf(s.file)}
              </button>
            ))}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground mt-3"
              onClick={async () => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                if (await send({ type: "forget", file: t.file })) show({ kind: "start" });
              }}
            >
              {confirm ? l("确认移出，保留文件", "Confirm · keep file") : l("移出知识库", "Unlist topic")}
            </Button>
            {confirm && (
              <Button variant="ghost" size="xs" onClick={() => setConfirm(false)}>
                {l("取消", "Cancel")}
              </Button>
            )}
          </div>
        </div>
      </div>
      <Evidence topic={t} />
    </>
  );
}

function Source({ file, loc }: { file: string; loc?: string }) {
  const { l, show, state, reveal, send, form, candidates } = useKnowledge();
  const [path, choose] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const source = state.sources.find((s) => s.file === file);
  const topics = state.topics.filter((t) => t.sources.some((s) => s.file === file));
  const [offset, setOffset] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  const data = useMatches({ query: "", file, offset, loc: offset === undefined ? loc : undefined }, !!source?.version);
  const start = data?.start ?? 0;
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    const hit = ref.current?.querySelector("[data-kb-hit]");
    if (hit) hit.scrollIntoView({ block: "center" });
    else if (ref.current) ref.current.scrollTop = 0;
  }, [ready, start]);
  if (!source) return <Overview />;
  return (
    <>
      <Header title={file}>
        {source.state !== "missing" && (
          <Button variant="ghost" size="xs" data-kb-original onClick={() => reveal(file)}>
            {l("打开原件", "Open file")}
            <ArrowUpRight />
          </Button>
        )}
        <Button size="xs" disabled={!source.version} onClick={() => form(false, [file])}>
          {l("整理主题", "Create topic")}
        </Button>
      </Header>
      <div className="min-h-0 flex-1 overflow-auto px-[6%] py-6" data-kb-source ref={ref}>
        <div className="mx-auto max-w-3xl">
          <h2 className="mb-2 text-base font-semibold wrap-anywhere">{file}</h2>
          <p className="text-muted-foreground mb-3 text-xs">
            {status(source, l)} · {source.passages} {l("段", "passages")}
          </p>
          {source.sameAs && (
            <button
              type="button"
              className={linkClass + " bg-muted/50 mb-3"}
              onClick={() => show({ kind: "source", file: source.sameAs! })}
            >
              {l("与以下来源内容相同", "Identical source")} · {source.sameAs}
              <ChevronRight className="ml-auto size-4 shrink-0" />
            </button>
          )}
          {!source.version && (
            <p className="text-muted-foreground mb-4 text-sm">
              {source.state === "missing"
                ? l(
                    "检查路径，或加入新位置的文件后更新关联主题。",
                    "Check the path, or add the moved file and update linked topics."
                  )
                : l(
                    "请检查文件大小、权限或是否有可复制的文字。未提供 OCR。",
                    "Check limits, permissions and selectable text. OCR is not included."
                  )}
            </p>
          )}
          {source.state === "missing" && topics.length > 0 && (
            <div className="mb-4 space-y-2">
              <p className="text-muted-foreground text-xs">
                {l(
                  "若文件只是移动或改名，可选择新路径。内容一致时将生成待审阅的链接修改。",
                  "Select a moved file. Matching content allows a local link repair for review."
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <select
                  data-kb-new-path
                  className="border-border bg-background min-w-32 flex-1 rounded-md border p-1 text-sm"
                  value={path}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">{l("选择新位置", "Choose new location")}</option>
                  {candidates
                    .filter((f) => f !== file)
                    .map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!path}
                  data-kb-relink
                  onClick={async () => {
                    const state = await send({ type: "relink", old: file, file: path });
                    const draft = state?.drafts.find((d) => d.relink === file);
                    if (draft) show({ kind: "draft", id: draft.id });
                  }}
                >
                  {l("核对并修复链接", "Verify & relink")}
                </Button>
              </div>
            </div>
          )}
          {source.summary && (
            <p className="bg-muted/50 mb-4 rounded-md p-3 text-sm leading-6 wrap-anywhere">{source.summary}</p>
          )}
          {topics.length > 0 && <h3 className="text-muted-foreground text-xs">{l("关联主题", "Used by")}</h3>}
          {topics.map((t) => (
            <button key={t.file} className={linkClass} onClick={() => show({ kind: "topic", file: t.file })}>
              <BookOpen className="mt-0.5 size-4 shrink-0" />
              {nameOf(t.file)}
              <ChevronRight className="mt-0.5 ml-auto size-4 shrink-0" />
            </button>
          ))}
          {source.version && (
            <div className="border-divider mt-5 border-t py-4">
              <p className="text-muted-foreground mb-3 text-xs">{l("原文摘录", "Source passages")}</p>
              {data?.hits.map((p, i) => (
                <div
                  key={i}
                  data-kb-hit={(loc && loc === p.loc) || undefined}
                  className={"mb-3 rounded-sm p-1 " + (loc && loc === p.loc ? "bg-selection" : "")}
                >
                  <p className="text-primary mb-1 text-xs wrap-anywhere">{p.loc}</p>
                  <p className="text-sm leading-6 wrap-anywhere whitespace-pre-wrap">{p.text}</p>
                </div>
              ))}
              {start > 0 && (
                <Button size="xs" variant="ghost" onClick={() => setOffset(start - 50)}>
                  {l("上一页", "Previous")}
                </Button>
              )}
              {data && data.total > start + 50 && (
                <Button size="xs" variant="ghost" onClick={() => setOffset(start + 50)}>
                  {l("下一页", "Next")}
                </Button>
              )}
            </div>
          )}
          {confirm && (
            <p className="my-2 text-xs">
              {l(
                "仅从当前库移除。保留原件、其他库、已有主题和草稿。相关主题将标为待更新。",
                "Keeps originals, other libraries, topics and drafts. Affected topics will be marked outdated."
              )}
            </p>
          )}
          <Button
            variant="outline"
            size="xs"
            data-kb-remove
            onClick={async () => {
              if (!confirm) {
                setConfirm(true);
                return;
              }
              if (await send({ type: "remove", files: [file] })) show({ kind: "start" });
            }}
          >
            {confirm ? l("确认移除", "Confirm removal") : l("移除来源", "Remove source")}
          </Button>
          {confirm && (
            <Button variant="ghost" size="xs" onClick={() => setConfirm(false)}>
              {l("取消", "Cancel")}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

function Selected() {
  const { page, state } = useKnowledge();
  if (page.kind === "pick") return <Pick />;
  if (page.kind === "form") return <Compose options={page} />;
  if (page.kind === "draft") {
    const item = state.drafts.find((d) => d.id === page.id);
    if (item) return <Review draft={item} />;
  }
  if (page.kind === "topic") {
    const topic = state.topics.find((t) => t.file === page.file);
    if (topic) return <TopicPage topic={topic} loc={page.loc} />;
  }
  if (page.kind === "source") return <Source file={page.file} loc={page.loc} />;
  return <Overview />;
}
export function KnowledgeDetail() {
  const { page } = useKnowledge();
  return (
    <section
      data-kb-detail
      className="bg-canvas absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden text-sm"
    >
      <Progress />
      <Selected key={JSON.stringify(page)} />
    </section>
  );
}
