import type { WorkspaceSample } from "@shared/collaboration";
import { extension } from "@shared/workspace-files";
import { fileIpc } from "@/ipc/file";
import type { PreviewResult } from "../editor/components/file-preview/preview.worker";

type Request = Extract<WorkspaceSample, { kind: "document" }>;

function parse(ext: string, source: string | Uint8Array) {
  return new Promise<PreviewResult>((resolve) => {
    const worker = new Worker(new URL("../editor/components/file-preview/preview.worker.ts", import.meta.url), {
      type: "module"
    });
    const timeout = setTimeout(() => finish({ error: true }), 20000);
    function finish(data: PreviewResult) {
      clearTimeout(timeout);
      worker.terminate();
      resolve(data);
    }
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish({ error: true });
    worker.postMessage({ ext, source });
  });
}

async function readPdf(bytes: Uint8Array, { page, offset }: Request) {
  const { openPdf } = await import("../editor/components/file-preview/open-pdf");
  let fail!: () => void;
  const failed = new Promise<never>((_, reject) => {
    fail = () => reject(new Error("PDF unavailable"));
  });
  const { task, close } = openPdf(bytes, fail);
  const timer = setTimeout(fail, 20000);
  try {
    const pdf = await Promise.race([task.promise, failed]);
    if (page > pdf.numPages) return { pages: pdf.numPages, error: "Page out of range" };
    const body = await Promise.race([pdf.getPage(page).then((p) => p.getTextContent()), failed]);
    const text = body.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("");
    return {
      page,
      pages: pdf.numPages,
      hasText: !!text.trim(),
      text: text.slice(offset, offset + 16000),
      next: offset + 16000 < text.length ? offset + 16000 : null,
      nextPage: page < pdf.numPages ? page + 1 : null
    };
  } finally {
    clearTimeout(timer);
    close();
  }
}

function paragraphs(html: string) {
  // Keep the parser output inert. No navigation, subresources, styles or images.
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  root.querySelectorAll("script,style,iframe,object,template").forEach((el) => el.remove());
  root.querySelectorAll("br").forEach((el) => el.replaceWith("\n"));
  const blocks = "p,h1,h2,h3,h4,h5,h6,pre,li,td,th,blockquote";
  const parts = Array.from(root.querySelectorAll(blocks))
    .filter((el) => !el.querySelector(blocks))
    .map((el) => el.textContent.trim())
    .filter(Boolean);
  return parts.length ? parts : (root.textContent ?? "").split(/\n+/).filter(Boolean);
}

export async function readDocument(path: string, req: Request) {
  const { file, sheet, start, count, column, columns, offset } = req;
  const ext = extension(file);
  if (ext === "pdf") return readPdf(await fileIpc.readPreview(path), req);
  const result = await parse(
    ext,
    ext === "csv" || ext === "tsv" ? (await fileIpc.read(path)).content : await fileIpc.readPreview(path)
  );
  if ("error" in result) return;
  if ("html" in result) {
    const all = paragraphs(result.html);
    const items: { paragraph: number; text: string }[] = [];
    let remaining = 16000;
    for (let i = start - 1; i < Math.min(start - 1 + count, all.length); i++) {
      const from = i === start - 1 ? offset : 0;
      const text = all[i].slice(from, from + remaining);
      items.push({ paragraph: i + 1, text });
      remaining -= text.length;
      if (from + text.length < all[i].length)
        return { paragraphs: all.length, items, next: { start: i + 1, offset: from + text.length } };
      if (!remaining) break;
    }
    return {
      paragraphs: all.length,
      items,
      next: start + items.length <= all.length ? { start: start + items.length, offset: 0 } : null
    };
  }
  const sheets = result.sheets.map((s, i) => ({
    sheet: i + 1,
    name: s.name,
    rows: s.rows.length,
    columns: s.columns,
    truncated: s.truncated
  }));
  const current = result.sheets[sheet - 1];
  if (!current) return { sheets, error: "Sheet out of range" };
  const width = Math.min(columns, Math.max(0, current.columns - column + 1));
  const limit = Math.max(64, Math.floor(16000 / Math.max(1, width * count)));
  let more = false;
  const rows = current.rows.slice(start - 1, start - 1 + count).map((row, i) => ({
    row: start + i,
    cells: Array.from({ length: width }, (_, j) => {
      const value = row[column - 1 + j] ?? "";
      if (value.length > offset + limit) more = true;
      return value.slice(offset, offset + limit);
    })
  }));
  return {
    sheets,
    sheet,
    column,
    rows,
    next: more ? offset + limit : null,
    nextRow: start + rows.length <= current.rows.length ? start + rows.length : null,
    nextColumn: column + width <= current.columns ? column + width : null
  };
}

// Extract once per file revision. Never silently treat a truncated spreadsheet as complete.
export async function knowledgePassages(path: string, file: string) {
  const ext = extension(file);
  const result: { loc: string; text: string }[] = [];
  let length = 0;
  function add(loc: string, value: string) {
    const text = value.trim();
    if (!text) return;
    length += text.length;
    if (length > 1_000_000 || result.length >= 20000) throw new Error("Document too large");
    result.push({ loc, text });
  }
  if (ext === "pdf") {
    const { openPdf } = await import("../editor/components/file-preview/open-pdf");
    const bytes = await fileIpc.readPreview(path);
    let fail!: () => void;
    const failed = new Promise<never>((_, reject) => {
      fail = () => reject(new Error("PDF unavailable"));
    });
    const { task, close } = openPdf(bytes, fail);
    const timer = setTimeout(fail, 20000);
    try {
      const pdf = await Promise.race([task.promise, failed]);
      for (let i = 1; i <= pdf.numPages; i++) {
        const body = await Promise.race([pdf.getPage(i).then((p) => p.getTextContent()), failed]);
        const text = body.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("");
        add("p." + i, text);
      }
    } finally {
      clearTimeout(timer);
      close();
    }
  } else {
    const data = await parse(
      ext,
      ext === "csv" || ext === "tsv" ? (await fileIpc.read(path)).content : await fileIpc.readPreview(path)
    );
    if ("error" in data) return;
    if ("html" in data) paragraphs(data.html).forEach((text, i) => add("¶" + (i + 1), text));
    else
      for (const sheet of data.sheets) {
        if (sheet.truncated) return;
        sheet.rows.forEach((row, i) =>
          add(
            (sheet.name ? sheet.name + " · " : "") + "R" + (i + 1),
            row
              .map((cell, j) => (cell ? "C" + (j + 1) + "=" + cell : ""))
              .filter(Boolean)
              .join(" | ")
          )
        );
      }
  }
  return result;
}
