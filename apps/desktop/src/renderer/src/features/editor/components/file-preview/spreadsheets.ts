import { read, utils } from "@e965/xlsx";
import { unzipSync } from "fflate";
import { MAX_CELLS, MAX_COLS, MAX_ROWS, type Sheet } from "./tables";

// Inspect the archive directory only, before asking the workbook reader to expand it.
function checkArchive(data: Uint8Array) {
  let entries = 0;
  let total = 0;
  unzipSync(data, {
    filter: (entry) => {
      total += entry.originalSize;
      if (++entries > 4096 || total > 96 * 1024 * 1024) throw new Error("Workbook is too large");
      return false;
    }
  });
}

export function readSheets(data: Uint8Array, ext: string): Sheet[] {
  if (data[0] === 0x50 && data[1] === 0x4b) checkArchive(data);
  else if (ext !== "xls" || data[0] !== 0xd0 || data[1] !== 0xcf) throw new Error("Invalid workbook");
  const book = read(data, {
    type: "array",
    sheetRows: MAX_ROWS + 1,
    cellHTML: false,
    cellFormula: false,
    bookVBA: false
  });
  const names = book.SheetNames.filter((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden);
  if (!names.length) throw new Error("Missing sheet");
  let remaining = MAX_CELLS;
  return names.slice(0, 64).map((name, index) => {
    const sheet = book.Sheets[name];
    const result: Sheet = { name, columns: 0, rows: [], truncated: names.length > 64 };
    if (!sheet?.["!ref"]) return result;
    const range = utils.decode_range(sheet["!ref"]);
    const columns = Math.min(range.e.c + 1, MAX_COLS);
    const budget = Math.floor(remaining / (Math.min(names.length, 64) - index));
    const count = Math.min(MAX_ROWS, range.e.r + 1, Math.floor(budget / columns));
    if (!Number.isInteger(columns) || columns < 1 || !Number.isInteger(count) || count < 1)
      throw new Error("Invalid sheet range");
    remaining -= count * columns;
    result.columns = columns;
    result.truncated ||= !!sheet["!fullref"] || columns <= range.e.c || count <= range.e.r;
    for (let r = 0; r < count; r++) {
      const row: string[] = [];
      for (let c = 0; c < columns; c++) {
        const cell = sheet[utils.encode_cell({ r, c })];
        row.push(cell ? utils.format_cell(cell) : "");
      }
      result.rows.push(row);
    }
    return result;
  });
}
