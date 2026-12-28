import { createContext } from "react";
import type { PreviewInput, PreviewResult } from "./preview.worker";

const MAX_SOURCE = 512 * 1024;
const MAX_TEXT = 512 * 1024;
const MAX_CELLS = 10000;
const MAX_ENTRIES = 4;

function smallResult(result: PreviewResult) {
  if ("error" in result) return false;
  if ("html" in result) return result.html.length <= MAX_TEXT;
  let cells = 0;
  let text = 0;
  for (const sheet of result.sheets) {
    cells += sheet.rows.length * sheet.columns;
    if (cells > MAX_CELLS) return false;
    for (const row of sheet.rows) {
      for (const value of row) text += value.length;
      if (text > MAX_TEXT) return false;
    }
  }
  return true;
}

function sameSource(left: PreviewInput["source"], right: PreviewInput["source"]) {
  if (left === right) return true;
  if (typeof left === "string" || typeof right === "string" || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

// One cache per workspace editor. Reuse parsing only after the normal authorized
// read: even a same-size rewrite before the file watcher fires must be visible.
export class PreviewCache {
  private entries: (PreviewInput & { result: PreviewResult })[] = [];

  get(ext: string, source: PreviewInput["source"]) {
    return this.entries.find((entry) => entry.ext === ext && sameSource(entry.source, source))?.result;
  }

  put(ext: string, source: PreviewInput["source"], result: PreviewResult) {
    if (source.length > MAX_SOURCE) return;
    const index = this.entries.findIndex((entry) => entry.result === result);
    if (index >= 0) this.entries.splice(index, 1);
    else if (!smallResult(result)) return;
    this.entries.unshift({ ext, source, result });
    if (this.entries.length > MAX_ENTRIES) this.entries.pop();
  }
}

export const PreviewCacheContext = createContext<PreviewCache | null>(null);
