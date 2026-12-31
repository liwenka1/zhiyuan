import { useState, type Ref } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AccessDetails, ReviewSession } from "@shared/collaboration";

export function GrantDetails({ session, ref }: { session: ReviewSession; ref: Ref<HTMLDetailsElement> }) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "collaboration" });
  const [items, setItems] = useState<AccessDetails | null>();
  const [limit, setLimit] = useState(50);
  const labels = [
    session.scope === "project" ? t("project") : session.readOnly ? t("readOnlyBadge") : t("allowProposals"),
    session.liveContext && t("liveBadge"),
    session.historyText && t("fullBadge"),
    items?.knowledge?.length
      ? (i18n.language.startsWith("zh") ? "知识库 · " : "Libraries · ") + items.knowledge.join("、")
      : null,
    items?.includeNewFiles && t("includingNew"),
    items?.saveConversation && t("savingChat")
  ].filter(Boolean);
  return (
    <details
      ref={ref}
      className="group text-muted-foreground border-divider shrink-0 border-t px-2 py-1 text-xs"
      onToggle={(e) => {
        if (!e.currentTarget.open) return;
        setLimit(50);
        void window.api.collaboration.permissions(session.task).then(
          (reply) => setItems(reply.ok ? reply.value : null),
          () => setItems(null)
        );
      }}
    >
      <summary
        data-access-details
        className="hover:bg-muted hover:text-foreground flex min-h-7 cursor-pointer list-none items-center gap-1 rounded-md px-1.5 font-medium"
      >
        <ChevronRight aria-hidden className="size-3.5 shrink-0 group-open:rotate-90" />
        {t("accessDetails")}
      </summary>
      <div
        className="max-h-[min(24vh,11rem)] overflow-auto overscroll-contain px-2 leading-5 wrap-anywhere select-text"
        data-grant-body
      >
        <p className="text-foreground">{labels.join(" · ")}</p>
        {session.memory && (
          <p data-grant-memory>
            {session.memory.role || (i18n.language.startsWith("zh") ? "项目共识" : "Project")} ·{" "}
            {i18n.language.startsWith("zh")
              ? session.memory.delivered
                ? "已提供"
                : "已授权"
              : session.memory.delivered
                ? "Provided"
                : "Authorized"}{" "}
            {session.memory.titles.join(" · ")}{" "}
            {session.memory.suggestions && (i18n.language.startsWith("zh") ? " · 可提交待审建议" : " · May suggest")}
          </p>
        )}
        {items === null && <p>{t("expired")}</p>}
        {items?.changes.map((x, i) => (
          <p key={i}>
            {t("pastChanges")} · {new Date(x.created).toLocaleString()} · {x.file}
          </p>
        ))}
        {items?.discussions.map((x, i) => (
          <p key={i}>
            {t("pastChats")} · {x}
          </p>
        ))}
        {items?.references.map((file) => (
          <p key={file} dir="auto">
            {t("readOnlyBadge")} · {file}
          </p>
        ))}
        {items?.files.slice(0, limit).map((file) => (
          <p key={file} dir="auto">
            {t(session.scope)} · {file}
          </p>
        ))}
        {items && items.files.length > limit && (
          <button className="text-primary cursor-pointer" onClick={() => setLimit((n) => n + 50)}>
            {t("showMore")}
          </button>
        )}
      </div>
    </details>
  );
}
