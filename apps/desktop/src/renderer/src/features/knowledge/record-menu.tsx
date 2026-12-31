import type { LibraryInfo } from "@shared/knowledge";
import {
  BookOpen,
  BookMarked,
  FileText,
  MessageCircleQuestion,
  RefreshCw,
  Unlink,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  Trash2
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { copyItem } from "@/components/app/workspace-file-items";
import { useKnowledge } from "./navigation";

export function LibraryItems({ library, toolbar = false }: { library: LibraryInfo; toolbar?: boolean }) {
  const { l, setManagement, choose, busy, state, send } = useKnowledge();
  const id = library.id;
  if (library.problem)
    return (
      <ContextMenuItem onClick={() => void choose(id)}>
        <RefreshCw />
        {l("查看问题", "Inspect issue")}
      </ContextMenuItem>
    );
  return (
    <>
      {toolbar ? (
        <ContextMenuItem data-kb-refresh disabled={busy} onClick={() => void send({ type: "list" })}>
          <RefreshCw />
          {l("检查更新", "Check for changes")}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem disabled={busy} data-kb-add-sources onClick={() => void choose(id, { kind: "pick" })}>
          <Plus />
          {l("添加来源", "Add sources")}
        </ContextMenuItem>
      )}
      <ContextMenuItem disabled={busy} data-kb-rename onClick={() => setManagement({ action: "rename", id })}>
        <Pencil />
        {l("重命名", "Rename")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        data-kb-delete
        variant="destructive"
        disabled={busy || state.libraries.length <= 1 || library.running}
        onClick={() => setManagement({ action: "delete", id })}
      >
        <Trash2 />
        {l("删除知识库", "Delete library")}
      </ContextMenuItem>
    </>
  );
}

type RecordType = "source" | "topic";

export function RecordItems({
  type,
  id,
  owners,
  select
}: {
  type: RecordType | "draft";
  id: string;
  owners?: string[];
  select?: (library?: string) => void;
}) {
  const { l, busy, all, form, state, reveal, setManagement, send, edits, notes } = useKnowledge();
  const { t } = useTranslation("note");
  if (type === "draft") {
    const draft = state.drafts.find((item) => item.id === id);
    if (!draft) return null;
    return (
      <>
        <ContextMenuItem onClick={() => select?.()}>
          <FileText />
          {l("审阅草稿", "Review draft")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyItem(edits.current.get(id) ?? draft.after)}>
          <Copy />
          {l("复制草稿", "Copy draft")}
        </ContextMenuItem>
        {draft.thread && (
          <ContextMenuItem disabled={busy} onClick={() => void send({ type: "open", thread: draft.thread! })}>
            <ExternalLink />
            {l("打开原对话", "Open conversation")}
          </ContextMenuItem>
        )}
      </>
    );
  }
  // In cross-library results the same source can have several owners. Select
  // an explicit owner before offering actions that would mutate its scope.
  if (select && all && owners?.length) {
    return (
      <>
        <ContextMenuItem
          data-kb-open-file
          disabled={busy || !notes.some((note) => note.id === id)}
          onClick={() => reveal(id)}
        >
          <ExternalLink />
          {type === "source" ? l("打开原件", "Open file") : l("打开编辑", "Edit")}
        </ContextMenuItem>
        {state.libraries
          .filter((lib) => owners.includes(lib.id))
          .map((lib) => (
            <ContextMenuItem key={lib.id} disabled={busy} onClick={() => select(lib.id)}>
              <BookOpen />
              <span className="max-w-64 truncate">
                {l("查看详情", "View details")} · {lib.name}
              </span>
            </ContextMenuItem>
          ))}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => void copyItem(id, true)}>
          <Copy />
          {t("contextMenu.copyRelativePath")}
        </ContextMenuItem>
      </>
    );
  }
  const source = type === "source" ? state.sources.find((s) => s.file === id) : undefined;
  const topic = type === "topic" ? state.topics.find((s) => s.file === id) : undefined;
  const files = topic ? topic.sources.map((s) => s.file) : [id];
  const disabled = busy || (!topic && !source?.version);
  return (
    <>
      {select && (
        <>
          <ContextMenuItem
            data-kb-open-file
            disabled={busy || (source ? source.state === "missing" : topic?.content == null)}
            onClick={() => reveal(id)}
          >
            {type === "source" ? <ExternalLink /> : <Pencil />}
            {type === "source" ? l("打开原件", "Open file") : l("打开编辑", "Edit")}
          </ContextMenuItem>
          <ContextMenuItem data-kb-organize disabled={disabled} onClick={() => form(false, files, topic?.file)}>
            <RefreshCw />
            {type === "source" ? l("整理主题", "Create topic") : l("更新主题", "Update topic")}
          </ContextMenuItem>
        </>
      )}
      {topic && topic.state === "current" && (
        <ContextMenuItem
          data-kb-remember
          onClick={() => {
            const selected = window.getSelection();
            const host = document.querySelector<HTMLElement>("[data-kb-topic] [data-topic-file]");
            const excerpt =
              selected &&
              selected.anchorNode &&
              selected.focusNode &&
              host?.dataset.topicFile === topic.file &&
              host.dataset.topicLibrary === state.library &&
              host.dataset.topicVersion === topic.version &&
              host.contains(selected.anchorNode) &&
              host.contains(selected.focusNode) &&
              topic.content?.includes(selected.toString())
                ? selected.toString().slice(0, 2000)
                : "";
            window.dispatchEvent(
              new CustomEvent("app:remember", {
                detail: {
                  title: topic.file.split("/").pop()!.replace(/\.md$/i, "").slice(0, 100),
                  text: excerpt,
                  source: { kind: "wiki", library: state.library, file: topic.file, digest: topic.version }
                }
              })
            );
          }}
        >
          <BookMarked />
          {l("记为约定", "Remember")}
        </ContextMenuItem>
      )}
      <ContextMenuItem data-kb-ask-sources disabled={disabled} onClick={() => form(true, files)}>
        <MessageCircleQuestion />
        {l("基于来源提问", "Ask about sources")}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => void copyItem(id, true)}>
        <Copy />
        {t("contextMenu.copyRelativePath")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        data-kb-remove
        variant="destructive"
        disabled={busy || (!source && !topic)}
        onClick={() => setManagement({ action: type === "topic" ? "forget" : "remove", id: state.library, file: id })}
      >
        <Unlink />
        {type === "source" ? l("移除来源", "Remove source") : l("移出知识库", "Unlist topic")}
      </ContextMenuItem>
    </>
  );
}
