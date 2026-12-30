import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/button";

export function PageControls({
  page,
  count,
  onPage
}: {
  page: number;
  count: number;
  onPage: (value: number) => void;
}) {
  const { t } = useTranslation("note");
  return (
    <div
      data-page-controls
      className="flex shrink-0 items-center gap-1 text-xs tabular-nums @max-[530px]/filebar:gap-0.5"
    >
      <IconButton aria-label={t("fileView.prev")} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft />
      </IconButton>
      <input
        key={page}
        className="bg-muted h-7 rounded px-1 text-center"
        style={{ width: Math.max(34, String(count).length * 8 + 10) }}
        aria-label={t("fileView.page")}
        type="text"
        inputMode="numeric"
        defaultValue={page}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = String(page);
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          const n = Number(e.currentTarget.value);
          if (Number.isInteger(n) && n >= 1 && n <= count) onPage(n);
          else e.currentTarget.value = String(page);
        }}
      />
      <span className="text-muted-foreground">/ {count}</span>
      <IconButton aria-label={t("fileView.next")} disabled={page >= count} onClick={() => onPage(page + 1)}>
        <ChevronRight />
      </IconButton>
    </div>
  );
}
