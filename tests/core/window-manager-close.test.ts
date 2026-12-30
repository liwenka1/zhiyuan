import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  let nextWindowId = 1;
  class BrowserWindow extends EventEmitter {
    constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
      super();
    }
    id = nextWindowId++;
    webContents = Object.assign(new EventEmitter(), {
      send: vi.fn(),
      isCrashed: vi.fn(() => false),
      setWindowOpenHandler: vi.fn()
    });
    setTitle = vi.fn();
    setRepresentedFilename = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    isDestroyed = vi.fn(() => false);
    show = vi.fn();
    close = vi.fn(() => {
      const event = { preventDefault: vi.fn() };
      this.emit("close", event);
      if (!event.preventDefault.mock.calls.length) this.destroy();
    });
    destroy = vi.fn(() => this.emit("closed"));
  }
  return {
    BrowserWindow,
    app: { name: "test" },
    shell: { openExternal: vi.fn() },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }) }
  };
});
vi.mock("@electron-toolkit/utils", () => ({
  is: {
    get dev() {
      return false;
    }
  }
}));
vi.mock("../../apps/desktop/src/main/theme", () => ({
  themeManager: { getSnapshot: () => ({ theme: "light", surface: { preset: "neutral" } }) }
}));
vi.mock("../../apps/desktop/src/main/config", () => ({ configManager: { addRecentWorkspace: vi.fn() } }));
vi.mock("../../apps/desktop/src/main/file-watcher", () => ({ fileWatcherManager: { stopWatching: vi.fn() } }));
vi.mock("../../apps/desktop/src/main/diagnostics", () => ({ recordDiagnostic: vi.fn() }));

import { is } from "@electron-toolkit/utils";
import { windowManager } from "../../apps/desktop/src/main/window-manager";
import { findOpenTargetWindow } from "../../apps/desktop/src/main/external-open";
import { resolveMarkdownOpenTarget } from "../../apps/desktop/src/main/workspace/open-target";

function createScannedWindow(workspace: string) {
  const win = windowManager.createWindow(workspace);
  windowManager.setWorkspacePath(win.id, workspace);
  return win;
}

describe("managed windows", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const entry of windowManager.getAllEntries()) entry.window.emit("closed");
    windowManager.takeQuitRequest();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("fits the bottom navigation and title bar into the display even after opening several windows", async () => {
    const { screen } = await import("electron");
    const area = { x: -1100, y: 28, width: 1100, height: 690 };
    vi.spyOn(screen, "getPrimaryDisplay").mockReturnValue({ workArea: area } as Electron.Display);
    for (let i = 0; i < 4; i++) {
      const win = windowManager.createWindow();
      expect(win).toMatchObject({ options: area });
    }
  });

  it("navigates to the same renderer URL used by the IPC guard", () => {
    const win = windowManager.createWindow();
    expect(win.loadURL).toHaveBeenCalledExactlyOnceWith(windowManager.getEntryById(win.id)!.rendererUrl);
    expect(windowManager.getEntryById(win.id)!.rendererUrl).toMatch(/^file:.*\/renderer\/index\.html$/);
  });

  it("invalidates the source revision at switch start while keeping the workspace bound", () => {
    const first = path.resolve("first-workspace");
    const second = path.resolve("second-workspace");
    const win = windowManager.createWindow(first);
    windowManager.setWorkspacePath(win.id, first);
    const original = windowManager.getEntryById(win.id)!.workspaceRevision;

    windowManager.beginWorkspaceSwitch(win.id, first);
    expect(windowManager.getEntryById(win.id)!.workspaceRevision).toBe(original);
    windowManager.beginWorkspaceSwitch(win.id, second);
    expect(windowManager.getEntryById(win.id)).toMatchObject({
      workspacePath: first,
      scannedWorkspacePath: first,
      workspaceRevision: original + 1
    });
  });

  it("routes a nested note using the workspace root the window scanned", async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "zhiyuan-window-scan-")));
    const workspace = path.join(root, "actual");
    const nested = path.join(workspace, "subfolder");
    const filePath = path.join(nested, "note.md");
    const alias = path.join(root, "alias");
    try {
      await mkdir(nested, { recursive: true });
      await writeFile(filePath, "# Nested");
      await symlink(workspace, alias, process.platform === "win32" ? "junction" : "dir");
      const win = windowManager.createWindow();
      windowManager.setWorkspacePath(win.id, alias);

      expect(windowManager.getEntryById(win.id)!.workspacePath).toBe(workspace);
      expect(findOpenTargetWindow(resolveMarkdownOpenTarget(filePath))).toEqual({
        window: win,
        payload: { workspacePath: alias, filePath: path.join(alias, "subfolder", "note.md") }
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(["removed", "retargeted"])("routes using the real workspace if its scanned alias was %s", async (change) => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "zhiyuan-window-alias-")));
    const workspace = path.join(root, "workspace");
    const unfamiliar = path.join(root, "unrelated");
    const alias = path.join(root, "alias");
    const filePath = path.join(workspace, "nested", "note.md");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    try {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, "# Nested");
      await symlink(workspace, alias, linkType);
      const win = windowManager.createWindow();
      windowManager.setWorkspacePath(win.id, alias);
      await rm(alias, { recursive: true, force: true });
      if (change === "retargeted") {
        await mkdir(unfamiliar);
        await symlink(unfamiliar, alias, linkType);
      }

      expect(findOpenTargetWindow(resolveMarkdownOpenTarget(filePath))).toEqual({
        window: win,
        payload: { workspacePath: workspace, filePath }
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("allows a welcome window to close even when the renderer never registered a listener", () => {
    const win = windowManager.createWindow();
    const event = { preventDefault: vi.fn() };
    win.emit("close", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it("closes a restored workspace before the first scan without waiting for an absent editor", () => {
    const win = windowManager.createWindow("/restoring");
    const event = { preventDefault: vi.fn() };
    windowManager.deferQuit(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    win.close();
    expect(win.webContents.send).not.toHaveBeenCalled();
    expect(win.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not make an active editor wait for a second window that is still starting", () => {
    const active = createScannedWindow("/editing");
    const loading = windowManager.createWindow("/loading");
    windowManager.deferQuit({ preventDefault: vi.fn() });
    expect(loading.destroy).toHaveBeenCalledOnce();
    expect(loading.webContents.send).not.toHaveBeenCalled();
    expect(active.destroy).not.toHaveBeenCalled();
    expect(active.webContents.send).toHaveBeenCalledWith("window:prepare-close", 1);
    windowManager.allowClose(active.id, 1);
    expect(windowManager.getWindowCount()).toBe(0);
    expect(windowManager.takeQuitRequest()).toBe(true);
  });

  it("allows only an exact development entry reload while starting up", () => {
    const url = "http://localhost:5173/";
    vi.stubEnv("ELECTRON_RENDERER_URL", url);
    const dev = vi.spyOn(is, "dev", "get").mockReturnValue(true);
    const win = windowManager.createWindow("/restoring");
    const guard = (target: string) => {
      const event = { url: target, preventDefault: vi.fn() };
      win.webContents.emit("will-navigate", event);
      return event.preventDefault;
    };
    expect(guard(url)).not.toHaveBeenCalled();
    for (const target of [url + "arbitrary.html", url + "?other", "http://localhost:9999/", "https://example.org/"]) {
      expect(guard(target)).toHaveBeenCalledOnce();
    }
    windowManager.setWorkspacePath(win.id, "/restoring");
    expect(guard(url)).toHaveBeenCalledOnce();
    dev.mockRestore();
  });

  it("never waits on a crashed renderer, but still lets a live window save before quitting", () => {
    const crashed = createScannedWindow("/crashed");
    const live = createScannedWindow("/editing");
    vi.mocked(crashed.webContents.isCrashed).mockReturnValue(true);
    crashed.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
    expect(crashed.destroy).not.toHaveBeenCalled();
    windowManager.deferQuit({ preventDefault: vi.fn() });
    expect(crashed.webContents.send).not.toHaveBeenCalled();
    expect(crashed.destroy).toHaveBeenCalledOnce();
    expect(live.destroy).not.toHaveBeenCalled();
    expect(live.webContents.send).toHaveBeenCalledWith("window:prepare-close", 1);
    windowManager.allowClose(live.id, 1);
    expect(windowManager.takeQuitRequest()).toBe(true);
  });

  it("finishes a pending close if the renderer dies during the save handshake", () => {
    const win = createScannedWindow("/editing");
    win.close();
    expect(win.destroy).not.toHaveBeenCalled();
    vi.mocked(win.webContents.isCrashed).mockReturnValue(true);
    win.webContents.emit("render-process-gone", {}, { reason: "killed", exitCode: 9 });
    expect(win.destroy).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(win.show).not.toHaveBeenCalled();
    expect(windowManager.getEntryById(win.id)).toBeUndefined();
  });

  it("still intercepts workspace close while waiting for note saves", () => {
    const win = createScannedWindow("/workspace");
    const event = { preventDefault: vi.fn() };
    win.emit("close", event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(win.webContents.send).toHaveBeenCalledWith("window:prepare-close", 1);
  });

  it("retains an explicit quit across all renderer save handshakes", () => {
    const first = createScannedWindow("/workspace-first");
    const second = createScannedWindow("/workspace-second");
    const welcome = windowManager.createWindow();
    const event = { preventDefault: vi.fn() };

    windowManager.deferQuit(event);
    windowManager.deferQuit(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    expect(first.webContents.send).toHaveBeenCalledExactlyOnceWith("window:prepare-close", 1);
    expect(second.webContents.send).toHaveBeenCalledExactlyOnceWith("window:prepare-close", 1);
    expect(welcome.destroy).toHaveBeenCalledOnce();
    windowManager.allowClose(first.id, 1);
    windowManager.allowClose(second.id, 1);
    expect(windowManager.getWindowCount()).toBe(0);
    expect(windowManager.takeQuitRequest()).toBe(true);
    expect(windowManager.takeQuitRequest()).toBe(false);
  });

  it("cancels the quit request when a renderer does not acknowledge the save", () => {
    const win = createScannedWindow("/workspace");
    windowManager.deferQuit({ preventDefault: vi.fn() });

    vi.runAllTimers();

    expect(win.show).toHaveBeenCalledOnce();
    expect(win.destroy).not.toHaveBeenCalled();
    expect(windowManager.takeQuitRequest()).toBe(false);
  });

  it("includes a workspace opened during shutdown in the next quit request", () => {
    const original = createScannedWindow("/workspace-original");
    const event = { preventDefault: vi.fn() };
    windowManager.deferQuit(event);

    const added = createScannedWindow("/workspace-new");
    windowManager.deferQuit(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    expect(original.webContents.send).toHaveBeenCalledExactlyOnceWith("window:prepare-close", 1);
    expect(added.webContents.send).toHaveBeenCalledExactlyOnceWith("window:prepare-close", 1);
    windowManager.allowClose(original.id, 1);
    windowManager.allowClose(added.id, 1);
    expect(windowManager.getWindowCount()).toBe(0);
    expect(windowManager.takeQuitRequest()).toBe(true);
  });

  it("gives each window an independent resource capability and invalidates it on close", () => {
    const first = windowManager.createWindow("/workspace-a");
    const second = windowManager.createWindow("/workspace-b");
    const firstToken = windowManager.getEntryById(first.id)!.localResourceToken;
    const secondToken = windowManager.getEntryById(second.id)!.localResourceToken;
    expect(firstToken).toMatch(/^[a-f0-9]{64}$/);
    expect(secondToken).not.toBe(firstToken);
    expect(windowManager.getWorkspaceForResourceToken(firstToken)).toEqual({
      workspacePath: "/workspace-a",
      scannedWorkspacePath: null
    });
    first.emit("closed");
    expect(windowManager.getWorkspaceForResourceToken(firstToken)).toBeNull();
    expect(windowManager.getWorkspaceForResourceToken(secondToken)).toEqual({
      workspacePath: "/workspace-b",
      scannedWorkspacePath: null
    });
    vi.mocked(second.isDestroyed).mockReturnValue(true);
    expect(windowManager.getWorkspaceForResourceToken(secondToken)).toBeNull();
  });
});
