import path from "node:path";
import { visit } from "unist-util-visit";
import { createHash } from "node:crypto";
import { getMarkdownDestinations, markdownParser } from "@shared/markdown-links";
import { workspaceFileKind } from "@shared/workspace-files";

export class RequestError extends Error {}
export const lf = (s: string) => s.replace(/\r\n?/g, "\n");
export function rawIndex(raw: string, normalizedOffset: number) {
  let pos = 0;
  for (let i = 0; i < normalizedOffset; i++) {
    if (raw[pos] === "\r" && raw[pos + 1] === "\n") pos++;
    pos++;
  }
  return pos;
}
export function requireInput(value: unknown, message = "Invalid arguments"): asserts value {
  if (!value) throw new RequestError(message);
}

export function numberArg(value: unknown, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return fallback;
  requireInput(typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}

function metadata(text: string) {
  const fields = new Map(
    [...text.slice(0, 8192).matchAll(/<!--\s*((?:rss|web)-[\w-]+):\s*([^\r\n]*?)\s*-->/g)].map((match) => [
      match[1],
      match[2].slice(0, 500)
    ])
  );
  if (fields.has("rss-link") || fields.has("rss-title") || fields.has("rss-source"))
    return {
      kind: "rss",
      url: fields.get("rss-link"),
      title: fields.get("rss-title"),
      feed: fields.get("rss-source"),
      date: fields.get("rss-published")
    };
  if (fields.has("web-url"))
    return {
      kind: "web",
      url: fields.get("web-url"),
      title: fields.get("web-title"),
      date: fields.get("web-fetched-at")
    };
  return { kind: "note" };
}

interface Row {
  ref: string;
  file: string;
  version: number;
  body: string;
  digest: string;
  characters: number;
}
function noteLinks(body: string) {
  const links = new Set<string>();
  if (!body.includes("]")) return links;
  try {
    for (const { url } of getMarkdownDestinations(body, true)) links.add(url);
    if (/^\s{0,3}\[[^\]\n]+\]:/m.test(body)) {
      const tree = markdownParser.parse(body);
      const referenced = new Set<string>();
      visit(tree, "linkReference", (node) => {
        referenced.add(node.identifier);
      });
      visit(tree, "definition", (node) => {
        if (referenced.delete(node.identifier)) links.add(node.url);
      });
    }
  } catch {
    // A pathological nesting depth must not make already saved text disappear from the index.
    links.clear();
  }
  return links;
}

const pageSize = 30;
function page<T>(values: T[], start: number, size = pageSize) {
  return { items: values.slice(start, start + size), next: values.length > start + size ? start + size : null };
}

// Task-local snapshots. Only an explicitly shared file can resolve to a readable ref.
export class Notebook {
  private rows = new Map<string, Row & { links: Map<string, string>; folded: string }>();
  private paths = new Map<string, string>();
  private counter = 0;
  close() {
    this.rows.clear();
    this.paths.clear();
  }
  get size() {
    return this.rows.size;
  }
  get(ref: unknown) {
    requireInput(typeof ref === "string");
    const row = this.rows.get(ref);
    requireInput(row, "Unknown note in this task");
    return row;
  }
  private sorted() {
    return Array.from(this.rows.values()).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  }
  set(file: string, body: string | null) {
    const ref = this.paths.get(file) ?? "n" + ++this.counter;
    if (body === null) {
      this.rows.delete(ref);
      this.paths.delete(file);
      return;
    }
    body = lf(body);
    const digest = createHash("sha256")
      .update(body.trim().replace(/[ \t]+$/gm, ""))
      .digest("hex");
    const links = new Map<string, string>();
    for (const url of noteLinks(body)) {
      const raw = url.split(/[?#]/)[0];
      if (!raw || /^([a-z][\w+.-]*:|\/)/i.test(raw)) continue;
      let decoded;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        decoded = raw;
      }
      if (decoded.includes("\0") || decoded.length > 4096 || workspaceFileKind(decoded) !== "markdown") continue;
      links.set(url, path.posix.join(path.posix.dirname(file), decoded));
    }
    this.paths.set(file, ref);
    const characters = body.length - (body.match(/[\uD800-\uDBFF](?=[\uDC00-\uDFFF])/g)?.length ?? 0);
    this.rows.set(ref, {
      ref,
      file,
      body,
      digest,
      links,
      characters,
      folded: body.toLowerCase(),
      version: (this.rows.get(ref)?.version ?? 0) + 1
    });
  }
  catalog(offset: number, references: string[] = []) {
    const entries = page(this.sorted(), offset);
    return {
      ...entries,
      items: entries.items.map(({ ref, version, file, body, characters }) => ({
        ref,
        version,
        file,
        characters,
        readOnly: references.includes(file),
        source: metadata(body.slice(0, 8192))
      }))
    };
  }
  read(args: Record<string, unknown>) {
    const { ref, file, version, body } = this.get(args.ref);
    const lines = body.split("\n");
    const start = numberArg(args.line, 1, 1, lines.length);
    const column = numberArg(args.column, 0, 0, lines[start - 1].length);
    const count = numberArg(args.limit, 80, 1, 200);
    const remaining = lines
      .slice(start - 1, start - 1 + count)
      .join("\n")
      .slice(column);
    const boundary = /[\uD800-\uDBFF]/.test(remaining[15999] ?? "") ? 15999 : 16000;
    const text = remaining.slice(0, boundary);
    const parts = text.split("\n");
    const next =
      text.length < remaining.length
        ? { line: start + parts.length - 1, column: parts[parts.length - 1].length + (parts.length === 1 ? column : 0) }
        : start + count <= lines.length
          ? { line: start + count, column: 0 }
          : null;
    return { ref, file, version, source: metadata(body), line: start, column, text, next };
  }
  search(query: unknown, offset: number) {
    requireInput(
      typeof query === "string" && query.trim() && !/[\r\n\0]/.test(query) && query.length <= 300,
      "Supply a literal query"
    );
    const needle = query.toLowerCase();
    const items: Record<string, unknown>[] = [];
    let seen = 0;
    for (const row of this.sorted()) {
      if (!row.folded.includes(needle)) continue;
      const lines = String(row.body).split("\n");
      for (let index = 0; index < lines.length; index++) {
        const i = lines[index].toLowerCase().indexOf(needle);
        if (i === -1 || seen++ < offset) continue;
        if (items.length === pageSize) return { items, next: offset + pageSize };
        items.push({
          ref: row.ref,
          file: row.file,
          version: row.version,
          line: index + 1,
          excerpt: lines[index].slice(Math.max(0, i - 120), i + needle.length + 160)
        });
      }
    }
    return { items, next: null };
  }
  inspect(ref: unknown, offset: number) {
    const row = this.get(ref);
    const outline = markdownParser.parse(row.body).children.flatMap((node) =>
      node.type === "heading"
        ? [
            {
              line: node.position?.start.line,
              level: node.depth,
              title: row.body.slice(node.position?.start.offset, node.position?.end.offset).slice(0, 256)
            }
          ]
        : []
    );
    const refs = Array.from(this.rows.keys()).sort();
    const entries = [
      page(outline, offset),
      page([...row.links.keys()].sort(), offset),
      page(
        refs.filter((id) => [...this.get(id).links.values()].includes(row.file)),
        offset
      ),
      page(
        refs.filter((id) => id !== row.ref && this.get(id).digest === row.digest),
        offset
      )
    ] as const;
    const [headings, links, backlinks, duplicates] = entries;
    return {
      ref,
      version: row.version,
      source: metadata(row.body),
      outline: headings.items,
      links: links.items.map((url) => ({ url, target: this.paths.get(row.links.get(url)!) ?? null })),
      backlinks: backlinks.items.map((ref) => ({ ref })),
      duplicates: duplicates.items.map((ref) => ({ ref })),
      next: entries.some((item) => item.next !== null) ? offset + pageSize : null
    };
  }
}
