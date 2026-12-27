import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Re-measure each collapsed preview when the pane or its contents change.
function useDisclosure(text: string, detail?: string) {
  const id = useId();
  const preview = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = preview.current;
    if (!el || expanded) return;
    const measure = () => {
      setClipped(
        Array.from(el.children).some(
          (row) =>
            row.textContent?.includes("\n") ||
            row.scrollHeight > row.clientHeight + 1 ||
            row.scrollWidth > row.clientWidth + 1
        )
      );
    };
    el.scrollTop = 0;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, detail, expanded]);
  return { id, preview, clipped, expanded, toggle: () => setExpanded(!expanded) };
}

export function ChangeHeading({ file, previous }: { file: string; previous?: string }) {
  const { t } = useTranslation("editor", { keyPrefix: "record" });
  const { id, preview, clipped, expanded, toggle } = useDisclosure(file, previous);
  return (
    <div className="flex min-w-0 flex-1 items-start gap-1">
      <div
        id={id}
        ref={preview}
        data-change-path
        tabIndex={expanded ? 0 : undefined}
        className={cn(
          "min-w-0 flex-1 text-left select-text",
          expanded && "max-h-20 overflow-y-auto overscroll-contain wrap-anywhere"
        )}
        dir={expanded ? "auto" : "rtl"}
      >
        <h3 className={cn("font-medium", !expanded && "truncate")}>
          <bdi>{file}</bdi>
        </h3>
        {previous && (
          <p className={cn("text-muted-foreground text-xs", !expanded && "truncate")}>
            <bdi>{previous}</bdi>
          </p>
        )}
      </div>
      {(expanded || clipped) && (
        <IconButton
          data-path-toggle
          size="icon-xs"
          aria-controls={id}
          aria-expanded={expanded}
          aria-label={t(expanded ? "collapsePath" : "expandPath")}
          onClick={toggle}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </IconButton>
      )}
    </div>
  );
}

// Keep the disclosure outside the scroll area so files and collapse stay reachable
// even for a multi-page task.
export function RecordSummary({ text, detail }: { text: string; detail?: string }) {
  const { t } = useTranslation("editor", { keyPrefix: "record" });
  const { id, preview, clipped, expanded, toggle } = useDisclosure(text, detail);
  return (
    <section
      data-record-summary
      className="border-divider mx-2 mb-2 flex max-h-[40%] min-h-0 shrink-0 items-start gap-1 border-b pb-2 pl-2"
    >
      <div
        ref={preview}
        id={id}
        data-record-text
        tabIndex={expanded ? 0 : undefined}
        className={cn(
          "min-w-0 flex-1 self-stretch text-[13px] leading-5 wrap-anywhere select-text",
          expanded ? "overflow-y-auto overscroll-contain pr-1 whitespace-pre-wrap" : "overflow-hidden whitespace-normal"
        )}
      >
        <p dir="auto" className={cn("font-medium", !expanded && "line-clamp-2")}>
          {text}
        </p>
        {detail && detail !== text && (
          <p
            dir="auto"
            data-record-detail
            className={cn("text-muted-foreground mt-1 text-xs leading-5", !expanded && "line-clamp-1")}
          >
            {detail}
          </p>
        )}
      </div>
      {(expanded || clipped) && (
        <IconButton
          size="icon-xs"
          data-record-toggle
          aria-controls={id}
          aria-expanded={expanded}
          aria-label={t(expanded ? "collapse" : "expand")}
          onClick={toggle}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </IconButton>
      )}
    </section>
  );
}
