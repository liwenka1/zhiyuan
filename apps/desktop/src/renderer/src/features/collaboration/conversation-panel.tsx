import { useEffect, useRef, useState, type Ref } from "react";
import { ExternalLink, GitFork, RefreshCw, Star, Trash2, MessageSquareText } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Conversation, ConversationAction } from "@shared/collaboration";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { toast } from "sonner";

export function ConversationPanel({
  groupId,
  onUpdate,
  cancelRef
}: {
  groupId: string;
  onUpdate: () => void;
  cancelRef: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const [record, setRecord] = useState<Conversation>();
  const [confirm, setConfirm] = useState<"snapshot" | "forget">();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [showSnapshot, setShowSnapshot] = useState(false);
  const [opened, setOpened] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    window.api.collaboration
      .conversation(groupId, "check")
      .then(unwrapIpcResult)
      .then((value) => {
        if (live) {
          setRecord(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (live) {
          setFailed(true);
          setRecord(undefined);
        }
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [groupId, refresh]);
  const loaded = !!record;
  useEffect(() => {
    if (loaded) target.current?.scrollIntoView({ block: "start" });
  }, [loaded]);
  function check() {
    setBusy(true);
    setShowSnapshot(false);
    setOpened(false);
    setConfirm(undefined);
    setRefresh((x) => x + 1);
  }
  async function act(action: ConversationAction) {
    if (busy || !record) return;
    setBusy(true);
    setOpened(false);
    setConfirm(undefined);
    try {
      const next = unwrapIpcResult(await window.api.collaboration.conversation(groupId, action));
      if (action === "forget" || action === "star") {
        setRecord({ ...next, status: record.status });
        onUpdate();
      } else setOpened(true);
    } catch {
      if (action === "open" || action === "fork") setShowSnapshot(true);
      toast.error(t("chat.actionFailed"));
    } finally {
      setBusy(false);
    }
  }
  const hasSnapshot = !!record?.messages.length;
  const native = record?.status === "available" || record?.status === "archived";
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-chat-view>
      <header className="border-divider flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
        <h3 className="mr-auto inline-flex items-center gap-2 font-medium">
          <MessageSquareText className="text-primary size-4" />
          {t("chat.title")}
        </h3>
        {record && (
          <span className="text-muted-foreground text-xs" data-chat-status={record.status}>
            {t("chat." + record.status)} · {t("chat." + record.snapshot)}
          </span>
        )}
        <IconButton data-chat-refresh aria-label={t("chat.retry")} disabled={busy} onClick={check}>
          <RefreshCw />
        </IconButton>
        {hasSnapshot && (
          <>
            <IconButton
              data-chat-star
              aria-label={t(record?.starred ? "chat.unstar" : "chat.star")}
              aria-pressed={record?.starred}
              disabled={busy}
              onClick={() => void act("star")}
            >
              <Star className={record?.starred ? "text-primary fill-current" : ""} />
            </IconButton>
            <IconButton
              data-chat-forget
              aria-label={t("chat.forget")}
              disabled={busy}
              onClick={() => setConfirm("forget")}
            >
              <Trash2 />
            </IconButton>
          </>
        )}
      </header>
      <div data-chat-messages className="min-h-0 flex-1 overflow-auto px-5 py-4 select-text">
        {failed && (
          <p role="alert" className="text-muted-foreground text-sm">
            {t("chat.loadFailed")}
          </p>
        )}
        {!loaded && busy && (
          <p role="status" className="text-muted-foreground text-sm">
            {t("chat.loading")}
          </p>
        )}
        {record && !hasSnapshot && <p className="text-muted-foreground text-sm">{t("chat.empty")}</p>}
        {record?.messages.map((line, i) => {
          const start = line.target && !record.messages[i - 1]?.target;
          return (
            <div
              key={i}
              ref={start ? target : undefined}
              data-task-boundary={start || undefined}
              className="mx-auto max-w-3xl scroll-mt-4"
            >
              {start && (
                <div className="text-primary mb-5 flex items-center gap-3 text-xs">
                  {t("chat.boundary")}
                  <span className="bg-primary/25 h-px flex-1" />
                </div>
              )}
              <div className={cn("mb-6", line.role === "user" && "bg-muted/60 rounded-lg px-4 py-3")}>
                <h4 className="text-muted-foreground mb-2 text-xs font-medium">{t("chat." + line.role)}</h4>
                <div dir="auto" className="text-sm leading-7 wrap-anywhere whitespace-pre-wrap">
                  {line.text}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {record && (
        <footer className="border-divider flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
          {confirm ? (
            <>
              <p className="text-muted-foreground mr-auto min-w-40 flex-1 text-xs leading-5">
                {t(confirm === "forget" ? "chat.forgetNotice" : "chat.resumeNotice")}
              </p>
              <Button ref={cancelRef} variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(undefined)}>
                {t("cancel")}
              </Button>
              <Button
                data-chat-confirm
                variant={confirm === "forget" ? "destructive" : "default"}
                size="sm"
                disabled={busy}
                onClick={() => void act(confirm)}
              >
                {t(confirm === "forget" ? "chat.forget" : "chat.resume")}
              </Button>
            </>
          ) : (
            <>
              <p className="text-muted-foreground mr-auto min-w-32 flex-1 text-xs leading-5">
                {t(
                  opened
                    ? "chat.opened"
                    : native && !showSnapshot
                      ? "chat.forkHint"
                      : hasSnapshot
                        ? "chat.fallbackHint"
                        : "chat.noFallback"
                )}
              </p>
              {native && (
                <Button data-chat-open variant="outline" size="sm" disabled={busy} onClick={() => void act("open")}>
                  <ExternalLink />
                  {t("chat.open")}
                </Button>
              )}
              {native && !showSnapshot ? (
                <Button data-chat-fork size="sm" disabled={busy} onClick={() => void act("fork")}>
                  <GitFork />
                  {t("chat.fork")}
                </Button>
              ) : (
                hasSnapshot && (
                  <Button data-chat-snapshot size="sm" disabled={busy} onClick={() => setConfirm("snapshot")}>
                    {t("chat.resume")}
                  </Button>
                )
              )}
            </>
          )}
        </footer>
      )}
    </section>
  );
}
