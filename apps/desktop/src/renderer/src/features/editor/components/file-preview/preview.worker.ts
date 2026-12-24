import { parseDelimited, type Sheet } from "./tables";

export type PreviewInput = { ext: string; source: string | Uint8Array };
export type PreviewResult = { sheets: Sheet[] } | { html: string } | { error: true };

async function parse({ ext, source }: PreviewInput): Promise<PreviewResult> {
  if (typeof source === "string") return { sheets: [parseDelimited(source, ext)] };
  if (["xls", "xlsx", "ods"].includes(ext)) {
    const { readSheets } = await import("./spreadsheets");
    return { sheets: readSheets(source, ext) };
  }
  if (ext === "doc" || ext === "ppt") {
    const { readLegacy } = await import("./legacy-office");
    return { html: await readLegacy(source, ext) };
  }
  const { readOffice } = await import("./office");
  return { html: await readOffice(source, ext) };
}

self.onmessage = ({ data }: { data: PreviewInput }) => {
  void parse(data)
    .then((result) => self.postMessage(result))
    .catch(() => self.postMessage({ error: true }));
};
