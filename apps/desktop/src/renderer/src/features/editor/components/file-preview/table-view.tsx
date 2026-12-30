import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { followScroll, usePosition } from "./reading-position";
import { MAX_HITS, PreviewFind } from "./preview-find";
import { PreviewMode } from "./preview-mode";
import { useTranslation } from "react-i18next";
import { PageControls } from "./page-controls";
import { columnName, type Sheet } from "./tables";

type Cell = { sheet: number; row: number; column: number };
function pageSize(sheet: Sheet) {
  return Math.min(100, Math.floor(5000 / Math.max(1, sheet.columns)));
}
export function TableView({
  sheets,
  tools,
  readOnly
}: {
  sheets: Sheet[];
  tools?: HTMLElement | null;
  readOnly?: boolean;
}) {
  const { t } = useTranslation("note");
  const place = usePosition();
  const [saved] = useState(() => place?.get("table"));
  const [name, choose] = useState(saved?.sheet ?? sheets[0].name);
  const [row, setRow] = useState(saved?.row ?? 0);
  const [hit, mark] = useState<Cell>();
  const viewport = useRef<HTMLDivElement>(null);
  const index = Math.max(
    0,
    sheets.findIndex((s) => s.name === name)
  );
  const sheet = sheets[index];
  const { rows, columns, truncated } = sheet;
  const size = pageSize(sheet);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = name === sheet.name ? Math.min(pages, Math.floor(row / size) + 1) : 1;
  const setPage = (next: number) => {
    mark(undefined);
    setRow((next - 1) * size);
  };
  if (name !== sheet.name) {
    choose(sheet.name);
    setRow(0);
  } else if (row > 0 && row >= rows.length) setRow((page - 1) * size);
  const start = (page - 1) * size;
  const end = Math.min(start + size, rows.length);
  const headers = Array.from({ length: columns }, (_, i) => columnName(i));
  useLayoutEffect(() => {
    const el = viewport.current!;
    const last = place?.get("table");
    const initial = last?.sheet === sheet.name && last.row === start ? last.offset : { top: 0, left: 0 };
    const record = (offset: typeof initial) => place?.set("table", { sheet: sheet.name, row: start, offset });
    record(initial);
    return followScroll(el, initial, record);
  }, [sheet.name, start, place]);
  const scan = useCallback(
    (query: string) => {
      const key = query.toLowerCase();
      const hits: Cell[] = [];
      for (const [i, s] of sheets.entries())
        for (const [r, values] of s.rows.entries())
          for (const [j, value] of values.entries()) {
            if (value.toLowerCase().includes(key)) {
              if (hits.length === MAX_HITS) return { hits, partial: true };
              hits.push({ sheet: i, row: r, column: j });
            }
          }
      return { hits, partial: sheets.some((s) => s.truncated) };
    },
    [sheets]
  );
  useLayoutEffect(() => {
    if (hit)
      viewport.current?.querySelector("[data-cell-match]")?.scrollIntoView({ block: "center", inline: "center" });
  }, [hit]);
  return (
    <div
      data-table-preview
      data-sheet={index + 1}
      data-first-row={start + 1}
      data-last-row={end}
      className="flex h-full min-h-0 w-full flex-col border-t"
    >
      {tools &&
        createPortal(
          <>
            {readOnly && <PreviewMode />}
            {pages > 1 && <PageControls page={page} count={pages} onPage={setPage} />}
          </>,
          tools
        )}
      <PreviewFind
        tools={tools}
        focus={viewport}
        scan={scan}
        select={(cell) => {
          mark(cell && { ...cell });
          if (!cell) return;
          choose(sheets[cell.sheet].name);
          setRow(cell.row);
        }}
      />
      <div
        ref={viewport}
        className="min-h-0 flex-1 overflow-auto outline-none"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "PageDown" && event.key !== "PageUp") return;
          const el = event.currentTarget;
          const down = event.key === "PageDown";
          if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 1) return;
          event.preventDefault();
          setPage(Math.min(pages, Math.max(1, page + (down ? 1 : -1))));
        }}
        key={index + "-" + page}
      >
        {rows.length ? (
          <table className="w-max min-w-full border-separate border-spacing-0 text-left text-sm select-text">
            <thead className="bg-muted sticky top-0 z-10 text-xs">
              <tr>
                <th className="bg-muted sticky left-0 border-r border-b" />
                {headers.map((name) => (
                  <th key={name} className="text-muted-foreground h-8 border-r border-b px-3 text-center font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(start, end).map((row, i) => (
                <tr className="hover:bg-muted/40" key={start + i}>
                  <th
                    scope="row"
                    className="text-muted-foreground bg-muted sticky left-0 w-10 border-r border-b px-2 text-right text-xs font-normal tabular-nums"
                  >
                    {start + i + 1}
                  </th>
                  {headers.map((name, j) => (
                    <td
                      key={name}
                      data-cell-match={(hit?.sheet === index && hit.row === start + i && hit.column === j) || undefined}
                      className="data-cell-match:bg-selection data-cell-match:ring-primary h-8 max-w-96 min-w-24 scroll-mt-9 scroll-ml-12 border-r border-b px-3 py-1 align-top break-words whitespace-pre-wrap data-cell-match:ring-2 data-cell-match:ring-inset"
                    >
                      {row[j] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-muted-foreground p-8 text-center text-sm">{t("fileView.empty")}</p>
        )}
      </div>
      <footer className="text-muted-foreground flex h-10 shrink-0 items-center gap-3 border-t px-3 py-1 text-xs whitespace-nowrap tabular-nums">
        {sheets.length > 1 && (
          <select
            className="bg-muted text-foreground max-w-48 min-w-0 rounded px-2 py-1"
            aria-label={t("fileView.sheet")}
            value={index}
            onChange={(e) => {
              choose(sheets[Number(e.target.value)].name);
              setPage(1);
            }}
          >
            {sheets.map((item, i) => (
              <option key={i} value={i}>
                {item.name}
              </option>
            ))}
          </select>
        )}
        <span className="ml-auto truncate">
          {rows.length > 0 && t("fileView.rows", { start: start + 1, end, count: rows.length })}{" "}
          {truncated && t("fileView.truncated")}
        </span>
      </footer>
    </div>
  );
}
