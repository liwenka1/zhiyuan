import { useEffect, useRef, useState } from "react";
import { isReadOnlyFile } from "@shared/workspace-files";
import type { Note } from "@/types";
import { workspaceIpc } from "@/ipc";
import { useWorkspaceStore } from "@/stores/use-workspace-store";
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

interface SearchResult {
  matches: ContentMatch[];
  unreadable: number;
  complete: boolean;
}

type ReadBatch = (ids: string[]) => Promise<(string | null)[]>;

export function createSearchSession() {
  let worker: Worker | undefined;
  let chars = 0;
  let retry: (() => void) | undefined;
  let stop: (() => void) | undefined;
  const removed = new Set<string>();
  // Keep version tokens for unopened files, never their bodies in the editor store.
  const resident = new Map<string, { version: string | NonNullable<Note["deferred"]>; length: number }>();
  function disableWorker() {
    worker?.terminate();
    worker = undefined;
    resident.clear();
    removed.clear();
    chars = 0;
    retry?.();
  }
  try {
    if (typeof Worker !== "undefined") {
      worker = new Worker(new URL("./content-search.worker.ts", import.meta.url), { type: "module" });
      worker.onerror = disableWorker;
    }
  } catch {
    // The chunked local path also works in renderers without worker support.
  }
  return {
    dispose() {
      stop?.();
      disableWorker();
    },
    search(request: number, query: string, notes: Note[], read: ReadBatch, done: (result: SearchResult) => void) {
      stop?.();
      let cancelled = false;
      let unreadable = 0;
      let index = 0;
      const matches: ContentMatch[] = [];
      let lastUpdate = -Infinity;
      if (resident.size) {
        const present = new Set(notes.map((note) => note.id));
        for (const [id, text] of resident) {
          if (present.has(id)) continue;
          resident.delete(id);
          chars -= text.length;
          removed.add(id);
        }
      }
      function receive(reply: ContentReply) {
        if (cancelled || reply.request !== request) return;
        matches.push(...reply.matches);
        const complete = matches.length > CONTENT_LIMIT || index >= notes.length;
        // Surface early matches without re-rendering the popover on every disk batch.
        if (complete || (reply.matches.length && performance.now() - lastUpdate >= 100)) {
          lastUpdate = performance.now();
          done({ matches: matches.slice(), unreadable, complete });
        }
        if (!complete) void sendNext();
      }
      async function sendNext() {
        const target = worker;
        const candidates: Note[] = [];
        const needed: string[] = [];
        let copied = 0;
        while (index < notes.length && candidates.length < 256 && copied < BATCH_CHARS) {
          const note = notes[index++];
          if (isReadOnlyFile(note.id)) continue;
          candidates.push(note);
          if (resident.get(note.id)?.version === (note.deferred ?? note.content)) continue;
          if (note.deferred) needed.push(note.id);
          // Files just observed by the watcher have not been stat-ed. Bound that batch too.
          copied += note.deferred ? note.deferred.bytes || BATCH_CHARS / 8 : note.content.length;
        }
        const texts = needed.length ? await read(needed).catch(() => []) : [];
        // A worker failure restarts the scan while an older disk read can still be pending.
        if (cancelled || worker !== target) return;
        const batch: ContentBatch = {
          request,
          query,
          files: [],
          limit: CONTENT_LIMIT + 1 - matches.length
        };
        let cursor = 0;
        for (const note of candidates) {
          const { id } = note;
          const version = note.deferred ?? note.content;
          const previous = resident.get(id);
          if (previous?.version === version) {
            batch.files.push({ id });
            continue;
          }
          if (previous) {
            chars -= previous.length;
            resident.delete(id);
            removed.add(id);
          }
          const content = note.deferred ? texts[cursor++] : note.content;
          if (content == null) {
            unreadable++;
            continue;
          }
          const cache = !!worker && chars + content.length <= CACHE_CHARS;
          if (cache) {
            resident.set(id, { version, length: content.length });
            chars += content.length;
          }
          batch.files.push({ id, content, cache });
        }
        if (worker) {
          batch.removed = [...removed];
          try {
            worker.postMessage(batch);
            removed.clear();
          } catch {
            disableWorker();
          }
        } else {
          setTimeout(() => {
            if (!cancelled) receive(searchContent(batch, new Map()));
          }, 0);
        }
      }
      if (worker) {
        worker.onmessage = (event: MessageEvent<ContentReply>) => receive(event.data);
        retry = () => {
          index = 0;
          unreadable = 0;
          matches.length = 0;
          void sendNext();
        };
      }
      stop = () => {
        if (cancelled) return;
        cancelled = true;
        retry = undefined;
        if (worker) worker.onmessage = null;
      };
      void sendNext();
      return stop;
    }
  };
}

export function useContentSearch(notes: Note[], query: string) {
  const session = useRef<ReturnType<typeof createSearchSession> | null>(null);
  const sequence = useRef(0);
  const workspace = useWorkspaceStore((state) => state.workspacePath);
  const [result, setResult] = useState<({ notes: Note[]; query: string } & SearchResult) | null>(null);
  useEffect(
    () => () => {
      session.current?.dispose();
      session.current = null;
    },
    []
  );
  useEffect(() => {
    if (!query || !workspace) {
      setResult(null);
      return;
    }
    let stop: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      session.current ??= createSearchSession();
      stop = session.current.search(
        ++sequence.current,
        query,
        notes,
        (ids) => workspaceIpc.readSearchBatch(workspace, ids),
        (reply) => setResult({ query, notes, ...reply })
      );
    }, 100);
    return () => {
      window.clearTimeout(timer);
      stop?.();
    };
  }, [notes, query, workspace]);

  return result?.notes === notes && result.query === query ? result : null;
}
