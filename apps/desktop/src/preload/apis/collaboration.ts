import type { MemoryAction, MemorySeed, RoleBook } from "@shared/role-memory";
import type { MetadataAction, MetadataIssue, HistoryStorage } from "@shared/workspace-care";
import type { KnowledgeRequest, KnowledgeMatches, KnowledgeSearch, KnowledgeView } from "@shared/knowledge";
import { ipcRenderer } from "electron";
import type { IpcResultDTO } from "@shared";
import type {
  AccessDetails,
  WorkspaceSample,
  CollaborationInbox,
  ShareNotes,
  ReviewAction,
  ReviewPreview,
  ReviewSession,
  ConnectionAction,
  CodexConnection,
  Revision,
  RevisionInfo,
  ConversationAction,
  Conversation,
  ConversationSummary,
  RevisionRequest
} from "@shared/collaboration";

export const collaborationApi = {
  memorySource: (
    workspace: string,
    revision: number,
    group: string,
    scope: "task" | "file"
  ): Promise<IpcResultDTO<MemorySeed>> =>
    ipcRenderer.invoke("collaboration:memorySource", workspace, revision, group, scope),
  memory: (workspace: string, action: MemoryAction): Promise<IpcResultDTO<RoleBook>> =>
    ipcRenderer.invoke("collaboration:memory", workspace, action),
  onMemoryChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:memoryChanged", listener);
    return () => ipcRenderer.removeListener("collaboration:memoryChanged", listener);
  },
  storage: (token?: string): Promise<IpcResultDTO<HistoryStorage>> =>
    ipcRenderer.invoke("collaboration:storage", token),
  metadata: (action: MetadataAction): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("collaboration:metadata", action),
  knowledgeLibraries: (): Promise<IpcResultDTO<KnowledgeView["libraries"]>> =>
    ipcRenderer.invoke("collaboration:knowledgeLibraries"),
  knowledge: (action: KnowledgeRequest): Promise<IpcResultDTO<KnowledgeView>> =>
    ipcRenderer.invoke("collaboration:knowledge", action),
  knowledgeSearch: (query: KnowledgeSearch): Promise<IpcResultDTO<KnowledgeMatches>> =>
    ipcRenderer.invoke("collaboration:knowledgeSearch", query),
  onKnowledgeChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:knowledgeChanged", listener);
    return () => ipcRenderer.removeListener("collaboration:knowledgeChanged", listener);
  },
  connection: (action: ConnectionAction): Promise<IpcResultDTO<CodexConnection>> =>
    ipcRenderer.invoke("collaboration:connection", action),
  onConnectionChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:connectionChanged", listener);
    return () => ipcRenderer.removeListener("collaboration:connectionChanged", listener);
  },
  start: (request: ShareNotes): Promise<IpcResultDTO<ReviewSession>> =>
    ipcRenderer.invoke("collaboration:start", request),
  inbox: (): Promise<IpcResultDTO<CollaborationInbox>> => ipcRenderer.invoke("collaboration:inbox"),
  deny: (id: string): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("collaboration:deny", id),
  permissions: (task: string): Promise<IpcResultDTO<AccessDetails>> =>
    ipcRenderer.invoke("collaboration:permissions", task),
  stop: (task: string): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("collaboration:stop", task),
  decide: (action: ReviewAction): Promise<IpcResultDTO<ReviewSession>> =>
    ipcRenderer.invoke("collaboration:decide", action),
  preview: (task: string, id: number): Promise<IpcResultDTO<ReviewPreview>> =>
    ipcRenderer.invoke("collaboration:preview", task, id),
  history: (
    before?: number,
    query?: string,
    forSharing?: boolean
  ): Promise<IpcResultDTO<{ items: RevisionInfo[]; next: number | null; issues: MetadataIssue[] }>> =>
    ipcRenderer.invoke("collaboration:history", before, query, forSharing),
  conversations: (query: string): Promise<IpcResultDTO<ConversationSummary[]>> =>
    ipcRenderer.invoke("collaboration:conversations", query),
  conversation: (groupId: string, action: ConversationAction): Promise<IpcResultDTO<Conversation>> =>
    ipcRenderer.invoke("collaboration:conversation", groupId, action),
  revision: (id: number): Promise<IpcResultDTO<Revision>> => ipcRenderer.invoke("collaboration:revision", id),
  restore: (request: RevisionRequest): Promise<IpcResultDTO<{ file: string; removed: boolean }>> =>
    ipcRenderer.invoke("collaboration:restore", request),
  onSample: (read: (input: WorkspaceSample) => Promise<unknown>) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, input: WorkspaceSample) => {
      void read(input).then(
        (data) => ipcRenderer.send("collaboration:sampled", id, data),
        () => ipcRenderer.send("collaboration:sampled", id)
      );
    };
    ipcRenderer.on("collaboration:sample", listener);
    return () => {
      ipcRenderer.removeListener("collaboration:sample", listener);
    };
  },
  onChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("collaboration:changed", listener);
    return () => ipcRenderer.removeListener("collaboration:changed", listener);
  }
};
