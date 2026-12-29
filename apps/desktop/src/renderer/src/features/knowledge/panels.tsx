import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, LibraryBig, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { WorkspaceSlots } from "@/layouts/workspace-slots";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useKnowledge } from "./navigation";
import { KnowledgeDetail } from "./detail";
import { Library, Progress } from "./library";
import type { Page } from "./context";

function Libraries() {
  const { state, all, choose, show, l, busy } = useKnowledge();
  const row =
    "hover:bg-row-hover flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left aria-current:bg-selection aria-current:text-primary";
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-12">
        <h2 className="min-w-0 flex-1 truncate font-medium @max-[129px]/left:hidden">{l("知识库", "Knowledge")}</h2>
        <IconButton
          className="ml-auto"
          data-kb-create
          aria-label={l("新建知识库", "New library")}
          title={l("新建知识库", "New library")}
          disabled={busy}
          onClick={() => show({ kind: "manage", action: "create", id: "" })}
        >
          <Plus />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <button
          data-kb-library="all"
          aria-current={all || undefined}
          className={cn(row, "mb-2")}
          disabled={busy}
          onClick={() => void choose("all")}
        >
          <LibraryBig className="size-4 shrink-0" />
          <span className="truncate">{l("全部", "All")}</span>
          <span className="ml-auto text-xs tabular-nums">{state.libraries.length}</span>
        </button>
        <div className="border-divider space-y-1 border-t pt-2">
          {state.libraries.map((lib) => (
            <button
              key={lib.id}
              className={row}
              title={lib.name}
              data-kb-library={lib.id}
              aria-current={(!all && lib.id === state.library) || undefined}
              disabled={busy}
              onClick={() => void choose(lib.id)}
            >
              <BookOpen className="size-4 shrink-0 @max-[132px]/left:hidden" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[13px] leading-5 wrap-anywhere">{lib.name}</span>
                <span className="text-muted-foreground mt-0.5 block text-xs">
                  {lib.topics.length} {l("主题", "topics")} · {lib.files.length} {l("来源", "sources")}
                </span>
              </span>
              {lib.running ? (
                <LoaderCircle className="text-primary size-3.5 shrink-0 animate-spin" />
              ) : lib.failed ? (
                <span className="text-destructive">!</span>
              ) : lib.drafts > 0 ? (
                <span className="text-primary text-xs">{lib.drafts}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
function Manage({ page }: { page: Extract<Page, { kind: "manage" }> }) {
  const { state, l, show, manage, busy } = useKnowledge();
  const current = state.libraries.find((lib) => lib.id === page.id);
  const [name, setName] = useState(current?.name ?? "");
  const remove = page.action === "delete";
  const duplicate = state.libraries.some(
    (lib) => lib.id !== page.id && lib.name.normalize().toLowerCase() === name.trim().normalize().toLowerCase()
  );
  const ok = !busy && (remove ? !!current : !!name.trim() && !duplicate);
  const cancel = () => show({ kind: "start" });
  return (
    <form
      className="mx-auto w-full max-w-xl space-y-4 p-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void manage(page.action, page.id, name);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") cancel();
      }}
    >
      <h1 className="text-lg font-semibold wrap-anywhere">
        {remove
          ? l("删除知识库", "Delete library") + " · " + current?.name
          : current
            ? l("重命名知识库", "Rename library")
            : l("新建知识库", "New library")}
      </h1>
      {remove ? (
        <p className="text-muted-foreground text-sm leading-6">
          {l(
            "将清除此库的资料关联和待审草稿，并终止对此库的授权。保留原件、已生成的 Markdown 文件、历史记录和其他知识库。",
            "Remove this library’s memberships, access and drafts. Keep originals, published files, history and other libraries."
          )}
        </p>
      ) : (
        <>
          <input
            data-kb-name
            autoFocus
            className="bg-background border-divider focus:border-primary h-9 w-full rounded-md border px-3 outline-none"
            value={name}
            maxLength={64}
            placeholder={l("知识库名称", "Library name")}
            aria-label={l("知识库名称", "Library name")}
            onChange={(e) => setName(e.target.value)}
          />
          {duplicate && (
            <p role="alert" className="text-destructive text-xs">
              {l("名称已被使用", "Name already in use")}
            </p>
          )}
        </>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>
          {l("取消", "Cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!ok} data-kb-confirm variant={remove ? "destructive" : "default"}>
          {remove ? l("确认删除", "Delete") : current ? l("保存", "Save") : l("创建", "Create")}
        </Button>
      </div>
    </form>
  );
}

function Directory({ files }: { files?: string[] }) {
  const { l, state, choose, pick, busy } = useKnowledge();
  const count = new Set(state.libraries.flatMap((lib) => lib.files)).size;
  return (
    <div className="h-full overflow-auto px-[7%] py-9">
      <div className="mx-auto max-w-xl">
        <LibraryBig className="text-primary mb-4 size-7" />
        <h1 className="text-xl font-semibold">
          {files ? l("选择目标知识库", "Choose a library") : l("全部知识库", "All libraries")}
        </h1>
        <p className="text-muted-foreground mt-2 mb-5 text-sm leading-6">
          {files
            ? l("仅添加原件的引用，不复制文件。", "Link original files without making copies.")
            : l(
                "共 " + count + " 份原件。可以同时搜索所有库，也可以选择一个库整理、提问和维护。",
                count + " unique sources. Search all libraries, or choose one to organize, ask and review."
              )}
        </p>
        {state.libraries.map((lib) => (
          <button
            type="button"
            key={lib.id}
            disabled={busy}
            data-kb-target={lib.id}
            className="hover:bg-row-hover border-divider flex w-full cursor-pointer flex-wrap items-center gap-3 border-t px-1 py-4 text-left"
            onClick={() =>
              files?.length
                ? pick(files, undefined, lib.id)
                : void choose(lib.id, files ? { kind: "pick" } : { kind: "start" })
            }
          >
            <BookOpen className="text-muted-foreground size-4" />
            <span className="min-w-0 flex-1 font-medium wrap-anywhere">{lib.name}</span>
            <span className="text-muted-foreground text-xs">
              {lib.topics.length} {l("主题", "topics")} · {lib.files.length} {l("来源", "sources")}
              {lib.drafts > 0 && " · " + lib.drafts + l(" 待审", " pending")}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Detail() {
  const { page, library, state, all, l, show, choose, busy } = useKnowledge();
  if (page.kind === "manage" || page.kind === "target" || (all && page.kind === "start") || !library)
    return (
      <>
        <Progress />
        {page.kind === "manage" ? (
          <Manage key={page.action + page.id} page={page} />
        ) : page.kind === "target" ? (
          <Directory files={page.files} />
        ) : state.libraries.length ? (
          <Directory />
        ) : null}
      </>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {all ? (
        <button
          data-kb-owner
          className="text-primary hover:bg-row-hover shrink-0 cursor-pointer truncate px-4 py-2 text-left text-xs"
          onClick={() => void choose(library.id, page)}
        >
          {l("进入知识库", "Open library")} · {library.name} →
        </button>
      ) : (
        page.kind === "start" && (
          <div className="flex shrink-0 items-center justify-end gap-1 px-3 pt-3">
            <IconButton
              data-kb-rename
              aria-label={l("重命名", "Rename")}
              title={l("重命名", "Rename")}
              disabled={busy}
              onClick={() => show({ kind: "manage", action: "rename", id: library.id })}
            >
              <Pencil />
            </IconButton>
            {state.libraries.length > 1 && (
              <IconButton
                data-kb-delete
                title={l("删除知识库", "Delete library")}
                aria-label={l("删除知识库", "Delete library")}
                disabled={busy}
                onClick={() => show({ kind: "manage", action: "delete", id: library.id })}
              >
                <Trash2 />
              </IconButton>
            )}
          </div>
        )
      )}
      <div key={library.id} className="relative min-h-0 flex-1">
        <KnowledgeDetail />
      </div>
    </div>
  );
}
export function KnowledgePanels() {
  const { active, state } = useKnowledge();
  const slots = useContext(WorkspaceSlots);
  if (!slots?.left || !slots.middle || !slots.detail || (!active && !state.library)) return null;
  return (
    <>
      {createPortal(
        <div className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <Libraries />
        </div>,
        slots.left
      )}
      {createPortal(
        <div className={active ? "h-full min-h-0" : "hidden"}>
          <Library />
        </div>,
        slots.middle
      )}
      {createPortal(
        <div className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <Detail />
        </div>,
        slots.detail
      )}
    </>
  );
}
