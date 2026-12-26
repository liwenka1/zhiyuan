import path from "node:path";
import { visit } from "unist-util-visit";
import { createHash } from "node:crypto";
import { getMarkdownDestinations, markdownParser } from "@shared/markdown-links";
import { workspaceFileKind } from "@shared/workspace-files";

export class RequestError extends Error {}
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

// A task owns a disposable index. Only authorized text ever enters SQLite.
export class Notebook {
  private db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:");
  private counter = 0;
  constructor() {
    this.db.exec(`
      PRAGMA temp_store=MEMORY;
      CREATE TABLE notes(ref TEXT PRIMARY KEY, file TEXT UNIQUE, version INTEGER, body TEXT, folded TEXT, digest TEXT);
      CREATE INDEX copies ON notes(digest);
      CREATE TABLE links(src TEXT, url TEXT, target TEXT);
      CREATE INDEX backlinks ON links(target);
    `);
  }
  close() {
    this.db.close();
  }
  get size() {
    return Number(this.db.prepare("SELECT count(*) AS n FROM notes").get()?.n);
  }
  get(ref: unknown) {
    requireInput(typeof ref === "string");
    const row = this.db.prepare("SELECT ref, file, version, body, digest FROM notes WHERE ref=?").get(ref);
    requireInput(row, "Unknown note in this task");
    return row as unknown as Row;
  }
  private find(file: string) {
    return this.db.prepare("SELECT ref, version FROM notes WHERE file=?").get(file) as
      | Pick<Row, "ref" | "version">
      | undefined;
  }
  set(file: string, body: string | null) {
    const old = this.find(file);
    const ref = old?.ref ?? "n" + ++this.counter;
    this.db.prepare("DELETE FROM links WHERE src=?").run(ref);
    if (body === null) {
      this.db.prepare("DELETE FROM notes WHERE file=?").run(file);
      return;
    }
    body = body.replace(/\r\n?/g, "\n");
    const digest = createHash("sha256")
      .update(body.trim().replace(/[ \t]+$/gm, ""))
      .digest("hex");
    this.db
      .prepare("INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?,?)")
      .run(ref, file, (old?.version ?? 0) + 1, body, body.toLowerCase(), digest);
    const link = this.db.prepare("INSERT INTO links VALUES(?,?,?)");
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
      link.run(ref, url, path.posix.join(path.posix.dirname(file), decoded));
    }
  }
  catalog(offset: number, references: string[] = []) {
    const entries = this.db
      .prepare(
        "SELECT ref,version,file,substr(body,1,8192) AS head,length(body) AS characters FROM notes ORDER BY file LIMIT ? OFFSET ?"
      )
      .all(pageSize + 1, offset);
    return {
      items: entries.slice(0, pageSize).map(({ head, ...row }) => ({
        ...row,
        readOnly: references.includes(String(row.file)),
        source: metadata(String(head))
      })),
      next: entries.length > pageSize ? offset + pageSize : null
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
    for (const row of this.db
      .prepare("SELECT ref,file,version,body FROM notes WHERE instr(folded,?) ORDER BY file")
      .iterate(needle)) {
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
    const links = this.db
      .prepare(
        "SELECT DISTINCT url,notes.ref AS target FROM links LEFT JOIN notes ON notes.file=links.target WHERE links.src=? ORDER BY url LIMIT ? OFFSET ?"
      )
      .all(row.ref, pageSize + 1, offset);
    const backlinks = this.db
      .prepare("SELECT DISTINCT src AS ref FROM links WHERE target=? ORDER BY src LIMIT ? OFFSET ?")
      .all(row.file, pageSize + 1, offset);
    const duplicates = this.db
      .prepare("SELECT ref FROM notes WHERE digest=? AND ref<>? ORDER BY ref LIMIT ? OFFSET ?")
      .all(row.digest, row.ref, pageSize + 1, offset);
    const more =
      outline.length > offset + pageSize || [links, backlinks, duplicates].some((items) => items.length > pageSize);
    return {
      ref,
      version: row.version,
      source: metadata(row.body),
      outline: page(outline, offset).items,
      links: links.slice(0, pageSize),
      backlinks: backlinks.slice(0, pageSize),
      duplicates: duplicates.slice(0, pageSize),
      next: more ? offset + pageSize : null
    };
  }
}
