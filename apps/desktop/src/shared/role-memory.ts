// The renderer sends references to explicitly selected revisions, never memory bodies, to start a grant.
export interface MemoryRef {
  id: string;
  stamp: string;
}
export interface ProjectRole extends MemoryRef {
  revision: number;
  name: string;
  brief: string;
  active: boolean;
}
export interface MemoryText {
  title: string;
  text: string;
}
export interface MemorySource {
  library?: string;
  group?: string;
  revision?: number;
  file?: string;
  digest?: string;
  quote?: string;
  kind: "task" | "agent" | "archive" | "manual" | "wiki";
}
export interface MemoryVersion extends MemoryText {
  created: number;
  active: boolean;
  sources: MemorySource[];
  dependency?: MemoryRef;
}
export interface MemoryEntry extends MemoryRef {
  role: string | null;
  portable: boolean;
  versions: MemoryVersion[];
  stale: boolean;
  conflict?: boolean;
}
export interface MemorySuggestion extends MemoryRef, MemoryText {
  role: string | null;
  source: MemorySource;
  target?: MemoryRef;
  counterEvidence?: string;
  created: number;
}
export interface RoleBook {
  roles: ProjectRole[];
  entries: MemoryEntry[];
  suggestions: MemorySuggestion[];
  damaged: number;
}
export interface MemoryShare {
  role?: MemoryRef;
  entries: MemoryRef[];
  suggestions: boolean;
}
/** Local only. Never write memory titles or bodies into shared change history. */
export interface MemoryTrace {
  role?: string;
  entries: { id: string; version: number }[];
}
export interface MemoryReceipt {
  role?: string;
  titles: string[];
  delivered: boolean;
  suggestions: boolean;
}
export interface MemorySeed {
  preview?: { taskFiles?: string[]; stamp: string; before: string; after: string };
  title: string;
  text: string;
  source: MemorySource;
}
export interface Extraction {
  scope: "task" | "file";
  includeFileList: boolean;
  stamp: string;
  group: string;
  revision: number;
  includeBody: boolean;
  role?: MemoryRef;
}
export type MemoryAction =
  | { type: "list" }
  | { type: "role"; base?: MemoryRef; name: string; brief: string; active: boolean }
  | {
      type: "save";
      base?: MemoryRef;
      draft?: MemoryRef;
      compared?: string;
      role: string | null;
      portable: boolean;
      dependency?: MemoryRef;
      source?: MemorySource;
      title: string;
      text: string;
    }
  | { type: "toggle"; base: MemoryRef; active: boolean }
  | { type: "restore"; base: MemoryRef; index: number }
  | { type: "dismiss"; draft: MemoryRef }
  | { type: "extract"; input: Extraction }
  | { type: "cancel" }
  | { type: "forget"; base: MemoryRef };
export const memoryRef = ({ id, stamp }: MemoryRef): MemoryRef => ({ id, stamp });
export const latest = (entry: MemoryEntry) => entry.versions[entry.versions.length - 1];
export const topicKey = (title: string) => title.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
export const maxSharedMemories = 16;
export function rankedMemories(book: RoleBook, role: string | null, query: string) {
  const terms = new Set(
    topicKey(query)
      .match(/[a-z0-9_.-]{2,}|(?=\p{Script=Han})\p{Script=Han}+/gu)
      ?.flatMap((s) =>
        /[\u3400-\u9fff]/u.test(s) && s.length > 2
          ? Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2))
          : [s]
      )
  );
  return book.entries
    .filter((e) => !e.stale && latest(e).active && (e.role === null || e.role === role))
    .map((entry) => {
      const v = latest(entry);
      const title = topicKey(v.title);
      const body = topicKey(v.text);
      let score = 0;
      for (const term of terms) score += title.includes(term) ? 3 : body.includes(term) ? 1 : 0;
      return { entry, score };
    })
    .sort((a, b) => b.score - a.score || latest(b.entry).created - latest(a.entry).created)
    .map((v) => v.entry);
}
