import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WorkspaceSlots } from "@/layouts/workspace-slots";
import { useViewStore } from "@/stores";
import { TextQuote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export const rowClass =
  "hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] aria-current:bg-primary/10 aria-current:text-primary";
export const activeClass = "text-muted-foreground mb-1 mt-4 px-2 text-xs font-medium first:mt-1";

export function VersionColumns({
  kind,
  title,
  action,
  timeline,
  filesTitle,
  record,
  filesFooter,
  files,
  children
}: {
  kind: "git" | "review";
  title: string;
  action?: ReactNode;
  timeline: ReactNode;
  filesTitle: ReactNode;
  record?: ReactNode;
  filesFooter?: ReactNode;
  files: ReactNode;
  children: ReactNode;
}) {
  const slots = useContext(WorkspaceSlots);
  const sidebar = useViewStore((state) => state.showFolderSidebar);
  if (!slots?.left || !slots.middle || !slots.detail) return null;
  return (
    <>
      {createPortal(
        <>
          <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-11 @max-[132px]/left:gap-0 @max-[132px]/left:pr-1 @max-[132px]/left:pl-10">
            <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium @max-[132px]/left:text-xs">{title}</h2>
            {action}
          </header>
          <div
            className="flex min-h-0 flex-1 flex-col"
            data-task-list={kind === "review" || undefined}
            data-git-timeline={kind === "git" || undefined}
          >
            {timeline}
          </div>
        </>,
        slots.left
      )}
      {createPortal(
        <>
          <h2
            className={cn(
              "flex h-12 shrink-0 items-center gap-2 truncate px-4 text-[13px] font-medium",
              !sidebar && "pl-12"
            )}
          >
            {filesTitle}
          </h2>
          {record}
          <div
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
            data-review-list={kind === "review" || undefined}
            data-git-list={kind === "git" || undefined}
          >
            {files}
          </div>
          {filesFooter}
        </>,
        slots.middle
      )}
      {createPortal(children, slots.detail)}
    </>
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
