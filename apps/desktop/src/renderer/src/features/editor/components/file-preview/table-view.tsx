import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageControls } from "./page-controls";
import { columnName, type Sheet } from "./tables";

export function TableView({ sheets }: { sheets: Sheet[] }) {
  const { t } = useTranslation("note");
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState(1);
  const sheet = sheets[index];
  const { rows, columns, truncated } = sheet;
  const size = Math.min(100, Math.floor(5000 / Math.max(columns, 1)));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  // The current CSV/TSV can shrink while it is open on a later page.
  if (page > pages) setPage(pages);
  const start = (page - 1) * size;
  const end = Math.min(start + size, rows.length);
  const headers = Array.from({ length: columns }, (_, i) => columnName(i));
  return (
    <div
      data-table-preview
      data-sheet={index + 1}
      data-first-row={start + 1}
      data-last-row={end}
      className="flex h-full min-h-0 w-full flex-col border-t"
    >
      <div className="min-h-0 flex-1 overflow-auto" key={index + "-" + page}>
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
                      className="h-8 max-w-96 min-w-24 border-r border-b px-3 py-1 align-top break-words whitespace-pre-wrap"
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
      <footer className="text-muted-foreground flex min-h-10 flex-wrap items-center gap-3 border-t px-3 py-1 text-xs tabular-nums">
        {sheets.length > 1 && (
          <select
            className="bg-muted text-foreground max-w-48 rounded px-2 py-1"
            aria-label={t("fileView.sheet")}
            value={index}
            onChange={(e) => {
              setIndex(Number(e.target.value));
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
        <span className="mr-auto">
          {rows.length > 0 && t("fileView.rows", { start: start + 1, end, count: rows.length })}{" "}
          {truncated && t("fileView.truncated")}
        </span>
        {pages > 1 && <PageControls page={page} count={pages} onPage={setPage} />}
      </footer>
    </div>
  );
}
