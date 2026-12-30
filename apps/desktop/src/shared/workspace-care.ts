export interface MetadataTarget {
  kind: "history" | "registry" | "library" | "drafts";
  id: string;
}
export interface MetadataIssue extends MetadataTarget {
  backup?: { token: string; time: number };
}
export type MetadataAction = { type: "locate"; issue: MetadataIssue } | { type: "recover"; issue: MetadataIssue };
export type HistoryStorage = { bytes: number; orphans: number; reclaimable: number; blocked: boolean; token: string };
