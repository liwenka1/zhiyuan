import { parseDelimited, type Sheet } from "./tables";

export type PreviewInput = { ext: string; source: string };
export type PreviewResult = { sheets: Sheet[] } | { error: true };

self.onmessage = ({ data }: { data: PreviewInput }) => {
  try {
    const sheets = [parseDelimited(data.source, data.ext)];
    self.postMessage({ sheets } satisfies PreviewResult);
  } catch {
    self.postMessage({ error: true } satisfies PreviewResult);
  }
};
