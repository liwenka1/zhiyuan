import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Files,
  Lightbulb,
  Copy,
  ExternalLink,
  FileDiff,
  GitFork,
  KeyRound,
  MessageSquareText,
  Star,
  Trash2,
  ArrowLeftToLine,
  ArrowRightToLine
} from "lucide-react";
import { toast } from "sonner";
import type { ConversationSummary, Revision, RevisionRequest } from "@shared/collaboration";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { copyItem, WorkspaceFileItems } from "@/components/app/workspace-file-items";
import { unwrapIpcResult } from "@/lib/ipc-utils";

export function TaskItems({
  title,
  remember,
  view,
  sources,
  chat,
  access
}: {
  title: string;
  remember?: () => void;
  view: () => void;
  sources?: () => void;
  chat?: () => void;
  access?: () => void;
}) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "itemMenu" });
  return (
    <>
      <ContextMenuItem onClick={view}>
        <FileDiff />
        {t("details")}
      </ContextMenuItem>
      {remember && (
        <ContextMenuItem data-menu-remember onClick={remember}>
          <Lightbulb />
          {i18n.language.startsWith("zh") ? "从任务提炼…" : "Extract from task…"}
        </ContextMenuItem>
      )}
      {chat && (
        <ContextMenuItem data-menu-chat onClick={chat}>
          <MessageSquareText />
          {t("viewChat")}
        </ContextMenuItem>
      )}
      {sources && (
        <ContextMenuItem data-menu-sources onClick={sources}>
          <Files />
          {t("sources")}
        </ContextMenuItem>
      )}
      {access && (
        <ContextMenuItem data-menu-access onClick={access}>
          <KeyRound />
          {t("access")}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem data-menu-copy-task onClick={() => void copyItem(title)}>
        <Copy />
        {t("copyTask")}
      </ContextMenuItem>
    </>
  );
}

export function ReviewFileItems({
  remember,
  file,
  revision,
  select,
  restore,
  disabled,
  onOpened
}: {
  file: string;
  revision?: number;
  remember?: () => void;
  select: () => void;
  restore: (request: RevisionRequest) => void;
  disabled: boolean;
  onOpened: () => void;
}) {
  const { t, i18n } = useTranslation("editor");
  const [detail, setDetail] = useState<Revision>();
  useEffect(() => {
    if (!revision || !file) return;
    let live = true;
    window.api.collaboration
      .revision(revision)
      .then(unwrapIpcResult)
      .then((value) => {
        if (live && value.file === file) setDetail(value);
      })
      .catch(() => {
        if (live) toast.error(t("collaboration.historyError"));
      });
    return () => {
      live = false;
    };
  }, [file, revision, t]);
  const version = detail?.id === revision ? detail : undefined;
  const current = version && version.head === version.id;
  return (
    <>
      <ContextMenuItem data-menu-diff onClick={select}>
        <FileDiff />
        {t(file ? "itemMenu.diff" : "itemMenu.details")}
      </ContextMenuItem>
      {remember && (
        <ContextMenuItem data-menu-remember-file onClick={remember}>
          <Lightbulb />
          {i18n.language.startsWith("zh") ? "从此文件提炼…" : "Extract from this file…"}
        </ContextMenuItem>
      )}
      {file &&
        revision &&
        (["before", "after"] as const).map((side) => (
          <ContextMenuItem
            key={side}
            data-menu-revision={side}
            disabled={
              disabled ||
              !version ||
              version.action === "reply" ||
              (side === "before" ? !current && version.before === null : current || version.after === null)
            }
            onClick={() => version && restore({ id: version.id, head: version.head, side })}
          >
            {side === "before" ? <ArrowLeftToLine /> : <ArrowRightToLine />}
            {t(
              side === "after"
                ? "collaboration.restoreAfter"
                : current
                  ? "collaboration.undoVersion"
                  : "collaboration.restoreBefore"
            )}
          </ContextMenuItem>
        ))}
      {file && (
        <>
          <ContextMenuSeparator />
          <WorkspaceFileItems file={file} onOpened={onOpened} />
        </>
      )}
    </>
  );
}

export type ChatCommand = "open" | "fork" | "forget";
export function ArchiveItems({
  record,
  run,
  update
}: {
  record: ConversationSummary;
  run: (action: ChatCommand) => void;
  update: () => void;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration.chat" });
  async function toggleStar() {
    try {
      unwrapIpcResult(await window.api.collaboration.conversation(record.groupId, "star"));
      update();
    } catch {
      toast.error(t("actionFailed"));
    }
  }
  return (
    <>
      <ContextMenuItem data-menu-star onClick={() => void toggleStar()}>
        <Star />
        {t(record.starred ? "unstar" : "star")}
      </ContextMenuItem>
      <ContextMenuItem data-menu-open-chat onClick={() => run("open")}>
        <ExternalLink />
        {t("open")}
      </ContextMenuItem>
      <ContextMenuItem data-menu-fork onClick={() => run("fork")}>
        <GitFork />
        {t("fork")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem data-menu-forget variant="destructive" onClick={() => run("forget")}>
        <Trash2 />
        {t("forget")}
      </ContextMenuItem>
    </>
  );
}
