import { realpath } from "node:fs/promises";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import type { GitArea, GitAction, GitRestoreRequest } from "@shared/git";
import { WorkspaceGit } from "./repository";

export function registerGitHandlers() {
  const writing = new Set<string>();
  async function repo(event: Electron.IpcMainInvokeEvent) {
    const { workspacePath, workspaceRevision, scannedWorkspacePath } = getCallerWorkspaceScope(event);
    const valid = () => {
      if (event.sender.isDestroyed()) return false;
      const scope = getCallerWorkspaceScope(event);
      return scope.workspacePath === workspacePath && scope.workspaceRevision === workspaceRevision;
    };
    const root = await realpath(workspacePath);
    if (scannedWorkspacePath && root !== (await realpath(scannedWorkspacePath))) throw new Error("Workspace moved");
    return { root, git: new WorkspaceGit(root, valid) };
  }
  handleAppIpc(
    "git:state",
    wrapIpcHandlerWithEvent(async (event) => (await repo(event)).git.state())
  );
  handleAppIpc(
    "git:log",
    wrapIpcHandlerWithEvent(async (event, head: string, offset: number) => (await repo(event)).git.log(head, offset))
  );
  handleAppIpc(
    "git:commit-details",
    wrapIpcHandlerWithEvent(async (event, hash: string) => (await repo(event)).git.commitDetails(hash))
  );
  handleAppIpc(
    "git:compare",
    wrapIpcHandlerWithEvent(async (event, hash: string | null, area: GitArea, file: string) =>
      (await repo(event)).git.compare(hash, area, file)
    )
  );
  handleAppIpc(
    "git:preview-restore",
    wrapIpcHandlerWithEvent(async (event, request: GitRestoreRequest) =>
      (await repo(event)).git.previewRestore(request)
    )
  );
  handleAppIpc(
    "git:change",
    wrapIpcHandlerWithEvent(async (event, action: GitAction) => {
      const { root, git } = await repo(event);
      if (writing.has(root)) throw new Error("Repository busy");
      writing.add(root);
      try {
        await git.change(action);
      } finally {
        writing.delete(root);
      }
    })
  );
}
