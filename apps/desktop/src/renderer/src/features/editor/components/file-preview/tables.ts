import Papa from "papaparse";

export interface Sheet {
  name: string;
  rows: string[][];
  columns: number;
  truncated: boolean;
}

export const MAX_ROWS = 10000;
export const MAX_COLS = 200;
export const MAX_CELLS = 250000;

export function columnName(index: number) {
  let name = "";
  for (let column = index + 1; column > 0; column = Math.floor((column - 1) / 26))
    name = String.fromCharCode(65 + ((column - 1) % 26)) + name;
  return name;
}

export function parseDelimited(source: string, ext: string): Sheet {
  const sheet: Sheet = { name: "", rows: [], columns: 0, truncated: false };
  let cells = 0;
  let previousCursor = -1;
  Papa.parse<string[]>(source, {
    delimiter: ext === "tsv" ? "\t" : ",",
    step({ data, errors, meta }, parser) {
      if (errors.length) throw new Error("Invalid delimiter or quotes");
      // Papa emits a final empty row at the previous cursor for a trailing newline.
      if (meta.cursor === previousCursor && data.length === 1 && !data[0]) return;
      previousCursor = meta.cursor;
      if (sheet.rows.length >= MAX_ROWS || cells + Math.min(MAX_COLS, data.length) > MAX_CELLS) {
        sheet.truncated = true;
        parser.abort();
        return;
      }
      if (data.length > MAX_COLS) sheet.truncated = true;
      const row = data.slice(0, MAX_COLS);
      cells += row.length;
      sheet.rows.push(row);
      sheet.columns = Math.max(sheet.columns, row.length);
    }
  });
  return sheet;
}
