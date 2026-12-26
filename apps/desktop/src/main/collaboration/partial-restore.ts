import { Chunk, diff } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import type { RevisionRequest } from "@shared/collaboration";
import { requireInput, lf, rawIndex } from "./notebook";

// Locate the historical hunk from its coordinates, never by searching for its text elsewhere.
// Only move it past disjoint subsequent edits. A conflict requires a fresh comparison.
export function revertHunk(before: string, after: string, live: string, at: NonNullable<RevisionRequest["chunk"]>) {
  const left = lf(before),
    right = lf(after),
    current = lf(live);
  const chunks = Chunk.build(Text.of(left.split("\n")), Text.of(right.split("\n")), { scanLimit: 1000, timeout: 400 });
  const chunk = chunks.find((c) => c.fromA === at.fromA && c.fromB === at.fromB);
  requireInput(chunk && chunk.changes.length, "Missing change");
  const first = chunk.changes[0],
    last = chunk.changes[chunk.changes.length - 1];
  const from = chunk.fromB + first.fromB,
    to = chunk.fromB + last.toB;
  const undo = left.slice(chunk.fromA + first.fromA, chunk.fromA + last.toA);
  let shift = 0;
  for (const update of diff(right, current, { scanLimit: 1000, timeout: 400 })) {
    if (update.toA <= from && (update.fromA < from || from !== to)) {
      shift += update.toB - update.fromB - (update.toA - update.fromA);
    } else requireInput(update.fromA >= to && (from !== to || update.fromA > to), "Overlapping newer edit");
  }
  const start = from + shift,
    end = to + shift;
  requireInput(
    start >= 0 && end <= current.length && current.slice(start, end) === right.slice(from, to),
    "Change moved"
  );
  const crlf = live.includes("\r\n") || (!live.includes("\n") && before.includes("\r\n"));
  const inserted = crlf ? undo.replace(/\n/g, "\r\n") : undo;
  return live.slice(0, rawIndex(live, start)) + inserted + live.slice(rawIndex(live, end));
}
