import { realpath } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { handleAppIpc } from "../security/app-ipc";
import { getCallerWorkspaceScope } from "../security/window-context";
import { wrapIpcHandlerWithEvent } from "../ipc/ipc-result";
import type { GitArea, GitAction, GitPushRequest, GitPullRequest, GitRestoreRequest } from "@shared/git";
import { configManager } from "../config";
import { windowManager } from "../window-manager";
import { watchProtection } from "./workspace-protection";
import { WorkspaceGit } from "./repository";
import { watchReferences } from "./watch-refs";

export function registerGitHandlers() {
  const protections = new Map<Electron.WebContents, ReturnType<typeof watchProtection>>();
  const writing = new Set<string>();
  const watchers = new WeakMap<Electron.WebContents, () => void>();
  async function repo(event: Electron.IpcMainInvokeEvent) {
    const { workspacePath, workspaceRevision, scannedWorkspacePath } = getCallerWorkspaceScope(event);
    const valid = () => {
      if (event.sender.isDestroyed()) return false;
      const scope = getCallerWorkspaceScope(event);
      return scope.workspacePath === workspacePath && scope.workspaceRevision === workspaceRevision;
    };
    const root = await realpath(workspacePath);
    if (scannedWorkspacePath && root !== (await realpath(scannedWorkspacePath))) throw new Error("Workspace moved");
    return { root, git: new WorkspaceGit(root, valid), valid };
  }
  async function write<T>(event: Electron.IpcMainInvokeEvent, operation: (git: WorkspaceGit) => Promise<T>) {
    const { root, git } = await repo(event);
    if (writing.has(root)) throw new Error("Repository busy");
    writing.add(root);
    try {
      return await operation(git);
    } finally {
      writing.delete(root);
    }
  }
  handleAppIpc(
    "git:privacy",
    wrapIpcHandlerWithEvent(async (event) => {
      const guard = protections.get(event.sender);
      if (!guard) throw new Error("No active workspace protection");
      return guard.check();
    })
  );
  handleAppIpc(
    "git:auto-ignore",
    wrapIpcHandlerWithEvent(async (_event, enabled?: boolean) => {
      if (enabled === undefined) return configManager.getAutoIgnoreCollaboration();
      if (typeof enabled !== "boolean") throw new Error("Invalid auto-ignore preference");
      configManager.setAutoIgnoreCollaboration(enabled);
      for (const guard of protections.values()) void guard.refresh();
      for (const { window } of windowManager.getAllEntries()) {
        if (!window.isDestroyed()) window.webContents.send("git:auto-ignore-changed", enabled);
      }
      return enabled;
    })
  );
  handleAppIpc(
    "git:state",
    wrapIpcHandlerWithEvent(async (event) => (await repo(event)).git.state())
  );
  handleAppIpc(
    "git:refresh-refs",
    wrapIpcHandlerWithEvent(async (event, head: string, branch: string) =>
      (await repo(event)).git.refreshRefs(head, branch)
    )
  );
  handleAppIpc(
    "git:watch-refs",
    wrapIpcHandlerWithEvent(async (event, enabled: boolean) => {
      const { sender } = event;
      watchers.get(sender)?.();
      if (enabled !== true) return;
      let close: (() => void) | undefined;
      function stop() {
        if (watchers.get(sender) !== stop) return;
        watchers.delete(sender);
        sender.removeListener("destroyed", stop);
        sender.removeListener("did-navigate", stop);
        sender.removeListener("render-process-gone", stop);
        close?.();
      }
      watchers.set(sender, stop);
      sender.once("destroyed", stop);
      sender.once("did-navigate", stop);
      sender.once("render-process-gone", stop);
      try {
        const { git, valid } = await repo(event);
        const directories = await git.referenceDirectories();
        if (watchers.get(sender) !== stop) return;
        close = watchReferences(directories, () => {
          try {
            if (!valid()) return stop();
            sender.send("git:refs-changed");
          } catch {
            stop();
          }
        });
      } catch (error) {
        stop();
        throw error;
      }
    })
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
    "git:file-status",
    wrapIpcHandlerWithEvent(async (event) => (await repo(event)).git.fileStatus())
  );
  handleAppIpc(
    "git:preview-pull",
    wrapIpcHandlerWithEvent((event, head: string, branch: string, resumeKey?: string) =>
      write(event, (git) => git.previewPull(head, branch, resumeKey))
    )
  );
  handleAppIpc(
    "git:compare-pull",
    wrapIpcHandlerWithEvent(async (event, head: string, branch: string, key: string, file: string) =>
      (await repo(event)).git.comparePull(head, branch, key, file)
    )
  );
  handleAppIpc(
    "git:pull",
    wrapIpcHandlerWithEvent((event, request: GitPullRequest) => write(event, (git) => git.pull(request)))
  );
  handleAppIpc(
    "git:push-plan",
    wrapIpcHandlerWithEvent(async (event, head: string, branch: string) =>
      (await repo(event)).git.pushPlan(head, branch)
    )
  );
  handleAppIpc(
    "git:push",
    wrapIpcHandlerWithEvent((event, request: GitPushRequest) => write(event, (git) => git.push(request)))
  );
  handleAppIpc(
    "git:change",
    wrapIpcHandlerWithEvent((event, action: GitAction) =>
      write(event, async (git) => {
        await git.change(action);
        if (action.type === "init") await protections.get(event.sender)?.refresh();
      })
    )
  );

  // Only a successful workspace scan can attach an automatic writer. A renderer
  // cannot supply its own path, nor can a stale window keep writing after a switch.
  return (event: Electron.IpcMainInvokeEvent) => {
    const { sender } = event;
    const { workspacePath, workspaceRevision, scannedWorkspacePath } = getCallerWorkspaceScope(event);
    protections.get(sender)?.stop();
    const valid = () => {
      if (sender.isDestroyed()) return false;
      const entry = windowManager.getEntryByWebContents(sender);
      return entry?.workspaceRevision === workspaceRevision && entry.workspacePath === workspacePath;
    };
    const guard = watchProtection(
      workspacePath,
      () => valid() && (!scannedWorkspacePath || realpathSync.native(scannedWorkspacePath) === workspacePath),
      () => configManager.getAutoIgnoreCollaboration(),
      (result) => {
        if (valid()) sender.send("git:privacy-changed", result);
      }
    );
    function stop() {
      if (protections.get(sender)?.stop === stop) protections.delete(sender);
      sender.removeListener("destroyed", stop);
      sender.removeListener("did-navigate", stop);
      sender.removeListener("render-process-gone", stop);
      guard.stop();
    }
    protections.set(sender, { ...guard, stop });
    sender.once("destroyed", stop);
    sender.once("did-navigate", stop);
    sender.once("render-process-gone", stop);
  };
}
