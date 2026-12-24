import { searchContent, type ContentBatch } from "./content-search";

const cache = new Map<string, string>();
self.onmessage = (event: MessageEvent<ContentBatch>) => {
  self.postMessage(searchContent(event.data, cache));
};
