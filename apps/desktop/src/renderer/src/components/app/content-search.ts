export const CONTENT_LIMIT = 50;

export interface ContentMatch {
  kind: "content";
  id: string;
  name: string;
  line: number;
  column: number;
  before: string;
  match: string;
  after: string;
}

export interface ContentBatch {
  request: number;
  query: string;
  limit: number;
  files: { id: string; content?: string; cache?: boolean }[];
  removed?: string[];
}

export interface ContentReply {
  request: number;
  matches: ContentMatch[];
}

/** Literal, case-insensitive matches. Line and column are independent of the file's newline format. */
export function searchContent(batch: ContentBatch, cache: Map<string, string>): ContentReply {
  const matches: ContentMatch[] = [];
  const pattern = new RegExp(batch.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  for (const id of batch.removed ?? []) cache.delete(id);
  for (const { id, content, cache: keep } of batch.files) {
    if (content !== undefined && keep) cache.set(id, content);
    if (matches.length >= batch.limit || !batch.query) continue;
    const text = content ?? cache.get(id);
    if (!text || !pattern.test(text)) continue;
    // Return one context per matching line, including repeated occurrences in different paragraphs.
    let line = 1;
    let start = 0;
    const breaks = /\r\n?|\n/g;
    while (start < text.length && matches.length < batch.limit) {
      const next = breaks.exec(text);
      const paragraph = text.slice(start, next?.index);
      const found = pattern.exec(paragraph);
      if (found) {
        const column = found.index;
        const end = column + found[0].length;
        matches.push({
          kind: "content",
          id,
          name: id.slice(id.lastIndexOf("/") + 1),
          line,
          column,
          before: (column > 16 ? "…" : "") + paragraph.slice(Math.max(0, column - 16), column).trimStart(),
          match: found[0],
          after: paragraph.slice(end, end + 60).trimEnd() + (paragraph.length > end + 60 ? "…" : "")
        });
      }
      if (!next) break;
      start = breaks.lastIndex;
      line++;
    }
  }
  return { request: batch.request, matches };
}
