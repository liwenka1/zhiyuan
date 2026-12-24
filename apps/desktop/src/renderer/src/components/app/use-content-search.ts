import { useEffect, useRef, useState } from "react";
import { isAttachment } from "@shared/workspace-files";
import type { Note } from "@/types";
import {
  CONTENT_LIMIT,
  searchContent,
  type ContentBatch,
  type ContentMatch,
  type ContentReply
} from "./content-search";

// Keep only a bounded second copy of the active workspace's text, never attachment bytes.
const CACHE_CHARS = 12 * 1024 * 1024;
const BATCH_CHARS = 512 * 1024;

function createSearchSession() {
  let worker: Worker | undefined;
  let chars = 0;
  const resident = new Map<string, string>();
  try {
    if (typeof Worker !== "undefined") {
      worker = new Worker(new URL("./content-search.worker.ts", import.meta.url), { type: "module" });
    }
  } catch {
    // The chunked local path also works in renderers without worker support.
  }
  return {
    dispose() {
      worker?.terminate();
      resident.clear();
    },
    search(request: number, query: string, notes: Note[], done: (matches: ContentMatch[]) => void) {
      let cancelled = false;
      let index = 0;
      const matches: ContentMatch[] = [];
      const removed: string[] = [];
      if (resident.size) {
        const present = new Set(notes.map((note) => note.id));
        for (const [id, text] of resident) {
          if (present.has(id)) continue;
          resident.delete(id);
          chars -= text.length;
          removed.push(id);
        }
      }
      function receive(reply: ContentReply) {
        if (cancelled || reply.request !== request) return;
        matches.push(...reply.matches);
        if (matches.length > CONTENT_LIMIT || index >= notes.length) done(matches);
        else sendNext();
      }
      function sendNext() {
        const batch: ContentBatch = {
          request,
          query,
          files: [],
          removed: removed.splice(0),
          limit: CONTENT_LIMIT + 1 - matches.length
        };
        let copied = 0;
        while (index < notes.length && batch.files.length < 256 && copied < BATCH_CHARS) {
          const { id, content } = notes[index++];
          if (!content || isAttachment(id)) continue;
          const previous = resident.get(id);
          if (worker && previous === content) {
            batch.files.push({ id });
            continue;
          }
          if (previous !== undefined) {
            chars -= previous.length;
            resident.delete(id);
            batch.removed!.push(id);
          }
          const cache = !!worker && chars + content.length <= CACHE_CHARS;
          if (cache) {
            resident.set(id, content);
            chars += content.length;
          }
          batch.files.push({ id, content, cache });
          copied += content.length;
        }
        if (worker) worker.postMessage(batch);
        else
          window.setTimeout(() => {
            if (!cancelled) receive(searchContent(batch, new Map()));
          }, 0);
      }
      if (worker) {
        worker.onmessage = (event: MessageEvent<ContentReply>) => receive(event.data);
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          resident.clear();
          chars = 0;
          if (cancelled) return;
          index = 0;
          matches.length = 0;
          sendNext();
        };
      }
      sendNext();
      return () => {
        cancelled = true;
        if (worker) {
          worker.onmessage = null;
          worker.onerror = null;
        }
      };
    }
  };
}

export function useContentSearch(notes: Note[], query: string) {
  const session = useRef<ReturnType<typeof createSearchSession> | null>(null);
  const sequence = useRef(0);
  const [result, setResult] = useState<{ notes: Note[]; query: string; matches: ContentMatch[] } | null>(null);
  useEffect(
    () => () => {
      session.current?.dispose();
      session.current = null;
    },
    []
  );
  useEffect(() => {
    if (!query) {
      setResult(null);
      return;
    }
    let stop: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      session.current ??= createSearchSession();
      stop = session.current.search(++sequence.current, query, notes, (matches) =>
        setResult({ query, notes, matches })
      );
    }, 100);
    return () => {
      window.clearTimeout(timer);
      stop?.();
    };
  }, [notes, query]);

  return result?.notes === notes && result.query === query ? result.matches : null;
}
