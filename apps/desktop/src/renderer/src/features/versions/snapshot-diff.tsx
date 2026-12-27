import { Fragment, memo, type ClipboardEvent, type ReactNode } from "react";
import type { Chunk } from "@codemirror/merge";
import { Undo2 } from "lucide-react";

interface Props {
  before: string;
  after: string;
  left: string;
  right: string;
  chunks: readonly Chunk[];
  restoreLabel: string;
  activeChange: number;
  pendingChange?: number;
  onRestore?: (position: { fromA: number; fromB: number }, ordinal: number) => void;
}

// Chunk offsets cover whole lines. The inline change offsets are relative to each chunk.
function column(text: string, chunks: readonly Chunk[], side: "A" | "B", activeChange: number) {
  const from = side === "A" ? "fromA" : "fromB";
  const to = side === "A" ? "toA" : "toB";
  const rows: ReactNode[] = [];
  let offset = 0;
  for (const [index, chunk] of chunks.entries()) {
    // A leading newline can sit just before the line boundary (relative offset -1).
    // For a blank-line-only change the two line ranges can even both be empty.
    const blank = chunk.fromA === chunk.toA && chunk.fromB === chunk.toB;
    const start = blank ? chunk[from] + chunk.changes[0][from] : chunk[from];
    const end = blank ? chunk[from] + chunk.changes[0][to] : chunk[to];
    const marks: ReactNode[] = [];
    let cursor = start;
    for (const change of chunk.changes) {
      const a = Math.max(cursor, chunk[from] + change[from]);
      const b = Math.min(end, chunk[from] + change[to]);
      if (a >= b) continue;
      marks.push(text.slice(cursor, a), <span key={a}>{text.slice(a, b)}</span>);
      cursor = b;
    }
    rows.push(
      <Fragment key={index}>
        <div>{text.slice(offset, start)}</div>
        <div
          data-diff-change={index}
          data-highlighted={activeChange === index + 1 || undefined}
          className={end > start ? "snapshot-change" : undefined}
        >
          {marks}
          {text.slice(cursor, end)}
        </div>
      </Fragment>
    );
    offset = end;
  }
  rows.push(<div key="end">{text.slice(offset)}</div>);
  return rows;
}

// The browser's visual selection normalizes line breaks across the grid cells.
function copyText(event: ClipboardEvent<HTMLDivElement>) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
  event.clipboardData.setData("text/plain", range.toString());
  event.preventDefault();
}

// Both sides share one track per unchanged range and one per change, including empty
// insert/delete sides. Keeping each column together in the DOM preserves text selection.
export const SnapshotDiff = memo(function SnapshotDiff({
  before,
  after,
  left,
  right,
  chunks,
  restoreLabel,
  activeChange,
  pendingChange,
  onRestore
}: Props) {
  const gridRow = "1 / span " + (2 * chunks.length + 1);
  return (
    <div className="snapshot-diff" tabIndex={0}>
      <div data-diff-side="before" role="group" aria-label={left} onCopy={copyText} style={{ gridRow }}>
        {column(before, chunks, "A", activeChange)}
      </div>
      {onRestore && (
        <div className="snapshot-controls" style={{ gridRow }}>
          {chunks.map(({ fromA, fromB }, index) => (
            <button
              type="button"
              key={index}
              aria-label={`${restoreLabel} ${index + 1} / ${chunks.length}`}
              data-chunk={index}
              aria-current={pendingChange === index + 1 || undefined}
              style={{ gridRow: index * 2 + 2 }}
              onClick={(event) => {
                event.currentTarget.scrollIntoView({ block: "nearest" });
                onRestore({ fromA, fromB }, index + 1);
              }}
            >
              <Undo2 size={15} />
            </button>
          ))}
        </div>
      )}
      <div data-diff-side="after" role="group" aria-label={right} onCopy={copyText} style={{ gridRow }}>
        {column(after, chunks, "B", activeChange)}
      </div>
    </div>
  );
});
