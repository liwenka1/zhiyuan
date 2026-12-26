import type { ReactNode } from "react";
import { TextQuote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export const rowClass =
  "hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] aria-current:bg-primary/10 aria-current:text-primary";
export const activeClass = "text-muted-foreground mb-1 mt-4 px-2 text-xs font-medium first:mt-1";

export function VersionColumns({
  kind,
  timeline,
  files,
  children
}: {
  kind: "git" | "review";
  timeline: ReactNode;
  files: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1">
      <aside
        className="bg-sidebar border-divider flex w-[clamp(154px,16vw,244px)] shrink-0 flex-col border-r"
        data-task-list={kind === "review" || undefined}
        data-git-timeline={kind === "git" || undefined}
      >
        {timeline}
      </aside>
      <aside
        className="border-divider bg-background flex w-[clamp(162px,17vw,264px)] shrink-0 flex-col overflow-y-auto border-r p-2"
        data-review-list={kind === "review" || undefined}
        data-git-list={kind === "git" || undefined}
      >
        {files}
      </aside>
      {children}
    </div>
  );
}

export function ChangeFile({ file, code }: { file: string; code: string }) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const parts = file.split("/");
  const name = parts.pop();
  return (
    <>
      {code ? (
        <span
          aria-label={t("badge." + code)}
          className={cn(
            "w-4 shrink-0 text-center font-mono text-xs font-semibold",
            code === "A"
              ? "text-emerald-700 dark:text-emerald-400"
              : code === "D" || code === "U"
                ? "text-destructive"
                : code === "R"
                  ? "text-primary"
                  : "text-amber-700 dark:text-amber-400"
          )}
        >
          {code}
        </span>
      ) : (
        <TextQuote className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" dir="auto">
          {name || t("reply")}
        </span>
        {parts.length > 0 && <span className="text-muted-foreground block truncate text-xs">{parts.join("/")}</span>}
      </span>
    </>
  );
}
