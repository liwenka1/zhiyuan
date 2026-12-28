import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { maxHistory, maxDiscussions, type ConversationSummary, type RevisionInfo } from "@shared/collaboration";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";

export interface HistorySelection {
  changes: RevisionInfo[];
  chats: ConversationSummary[];
  full: boolean;
}

export const noHistory: HistorySelection = { changes: [], chats: [], full: false };

export function HistoryAccess({
  selection,
  onChange
}: {
  selection: HistorySelection;
  onChange: (value: HistorySelection) => void;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(false);
  const [limit, setLimit] = useState(50);
  const [page, setPage] = useState<number>();
  const [result, setResult] = useState<{
    items: (RevisionInfo | ConversationSummary)[];
    next?: number | null;
    error?: boolean;
  }>();
  const { changes, chats, full } = selection;
  const count = changes.length + chats.length;

  useEffect(() => {
    if (!open || picked) return;
    let valid = true;
    async function load() {
      try {
        const api = window.api.collaboration;
        if (chat) {
          const items = unwrapIpcResult(await api.conversations(query));
          if (valid) setResult({ items });
        } else {
          const { items, next } = unwrapIpcResult(await api.history(page, query, true));
          if (valid)
            setResult((prev) => ({
              items: [...(page ? (prev?.items ?? []) : []), ...items.filter((x) => x.file)],
              next
            }));
        }
      } catch {
        if (valid) setResult({ error: true, items: [] });
      }
    }
    const timer = setTimeout(() => void load(), query ? 200 : 0);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [open, query, page, picked, chat]);

  function reset() {
    setQuery("");
    setLimit(50);
    setPage(undefined);
    setResult(undefined);
  }
  const items = picked ? [...changes, ...chats] : result?.items;
  return (
    <details className="group text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary
        data-access-history
        className="text-foreground hover:text-primary flex min-h-6 cursor-pointer list-none items-center gap-1 font-medium"
      >
        <ChevronRight aria-hidden className="size-3.5 shrink-0 group-open:rotate-90" />
        {t("shareHistory", { count })}
      </summary>
      {open && (
        <div className="border-border mt-2 space-y-2 rounded-md border p-2">
          <div className="flex flex-wrap gap-1">
            {(["files", "chats", "picked"] as const).map((mode) => {
              const selected = picked ? mode === "picked" : mode === (chat ? "chats" : "files");
              return (
                <Button
                  key={mode}
                  data-history-mode={mode}
                  aria-pressed={selected}
                  variant={selected ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => {
                    if (selected) return;
                    reset();
                    setChat(mode === "chats");
                    setPicked(mode === "picked");
                  }}
                >
                  {t(mode === "files" ? "pastChanges" : mode === "chats" ? "pastChats" : "chosenHistory", { count })}
                </Button>
              );
            })}
          </div>
          {!picked && (
            <>
              <p className="text-muted-foreground leading-relaxed">
                {t(chat ? "chatWarning" : "pastWarning", { count: chat ? maxDiscussions : maxHistory })}
              </p>
              <Input
                type="search"
                value={query}
                className="h-7 text-xs"
                maxLength={500}
                aria-label={t("searchHistory")}
                placeholder={t("searchHistory")}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(50);
                  setPage(undefined);
                  setResult(undefined);
                }}
              />
            </>
          )}
          <div className="max-h-36 overflow-auto" key={query}>
            {items?.slice(0, limit).map((item) => {
              const change = "id" in item;
              const checked = change
                ? changes.some((x) => x.id === item.id)
                : chats.some((x) => x.groupId === item.groupId);
              const title = change ? item.file : item.title;
              const detail = change ? [item.goal, item.reason].filter(Boolean).join(" · ") : t("pastChats");
              return (
                <label
                  key={change ? item.id : item.groupId}
                  className="hover:bg-muted flex cursor-pointer items-start gap-2 rounded p-1.5"
                >
                  <input
                    className="accent-primary mt-0.5"
                    type="checkbox"
                    data-share-change={change ? item.file : undefined}
                    data-share-chat={!change || undefined}
                    checked={checked}
                    disabled={!checked && (change ? changes.length >= maxHistory : chats.length >= maxDiscussions)}
                    onChange={() => {
                      if (change) {
                        const next = checked ? changes.filter((x) => x.id !== item.id) : [...changes, item];
                        onChange({ ...selection, changes: next, full: full && next.length > 0 });
                      } else
                        onChange({
                          ...selection,
                          chats: checked ? chats.filter((x) => x.groupId !== item.groupId) : [...chats, item]
                        });
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-medium wrap-anywhere" title={title}>
                      {title}
                    </span>
                    <span className="text-muted-foreground line-clamp-2 wrap-anywhere" title={detail}>
                      {new Date(item.created).toLocaleString()} · {detail}
                    </span>
                  </span>
                </label>
              );
            })}
            {items && !items.length && (
              <p className="text-muted-foreground">{t(result?.error ? "historyError" : "noMatches")}</p>
            )}
            {items && items.length > limit ? (
              <Button size="xs" variant="ghost" onClick={() => setLimit((n) => n + 50)}>
                {t("showMore")}
              </Button>
            ) : (
              !picked &&
              !!result?.next && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setLimit((n) => n + 50);
                    setPage(result.next!);
                  }}
                >
                  {t("showMore")}
                </Button>
              )
            )}
          </div>
          {changes.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                data-history-text
                className="accent-primary"
                checked={full}
                onChange={(e) => onChange({ ...selection, full: e.target.checked })}
              />
              {t("pastFull")}
            </label>
          )}
        </div>
      )}
    </details>
  );
}
