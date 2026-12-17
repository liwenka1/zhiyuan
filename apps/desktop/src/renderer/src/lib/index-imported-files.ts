import { isAttachment } from "@shared/workspace-files";
import { useNoteStore, useWorkspaceStore } from "@/stores";
import { getWorkspaceRelativePath } from "./workspace-paths";

/** Batch metadata checks, but keep Markdown reads sequential and in drop order. */
export async function indexImportedFiles(paths: string[], workspacePath: string, revision: number) {
  const noteIds: string[] = [];
  const pending: Promise<void>[] = [];
  for (const path of paths) {
    const current = useWorkspaceStore.getState();
    if (current.revision !== revision || current.workspacePath !== workspacePath || current.isLoading) break;
    const id = getWorkspaceRelativePath(workspacePath, path);
    if (!id) continue;
    const added = useNoteStore.getState().handleFileAddedEvent(id, path);
    if (isAttachment(id)) {
      pending.push(added);
      if (pending.length === 128) await Promise.all(pending.splice(0));
    } else {
      await added;
      noteIds.push(id);
    }
  }
  await Promise.all(pending);
  return noteIds;
}
