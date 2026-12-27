import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Keep the disclosure outside the scroll area so files and collapse stay reachable
// even for a multi-page task. Measure the preview again after resizing either sidebar.
export function RecordSummary({ text, detail }: { text: string; detail?: string }) {
  const { t } = useTranslation("editor", { keyPrefix: "record" });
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
          (row) => row.scrollHeight > row.clientHeight + 1 || row.scrollWidth > row.clientWidth + 1
        )
      );
    };
    el.scrollTop = 0;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, detail, expanded]);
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
          "min-w-0 flex-1 self-stretch text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap select-text",
          expanded ? "overflow-y-auto overscroll-contain pr-1" : "overflow-hidden"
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
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </IconButton>
      )}
    </section>
  );
}
