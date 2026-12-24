import { beforeEach, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { openWith } from "../../apps/desktop/src/main/workspace/open-with";
const { choose, run } = vi.hoisted(() => ({ choose: vi.fn(), run: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showOpenDialog: choose } }));
vi.mock("node:child_process", () => ({ execFile: run }));
vi.mock("node:fs", () => ({ realpathSync: { native: (name: string) => name } }));

const win = { isDestroyed: () => false } as BrowserWindow;
const file = "/notes/报告 (2).zip";
beforeEach(() => {
  vi.clearAllMocks();
  run.mockImplementation((...args) => args.at(-1)(null));
});

it.runIf(process.platform !== "win32")(
  "never opens a file when the application dialog is cancelled or the workspace changes",
  async () => {
    choose.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await openWith(win, () => file);
    choose.mockResolvedValueOnce({ canceled: false, filePaths: ["/Applications/Viewer.app"] });
    const validate = vi.fn().mockReturnValueOnce(file).mockReturnValueOnce("/new/file.zip");
    await expect(openWith(win, validate)).rejects.toThrow("Workspace changed");
    expect(run).not.toHaveBeenCalled();
  }
);

it("passes the path as a single argument to the platform picker or the selected installed app", async () => {
  const mac = process.platform === "darwin";
  const application = mac ? "/Applications/Local Viewer.app" : "/usr/share/applications/viewer.desktop";
  choose.mockResolvedValueOnce({ canceled: false, filePaths: [application] });
  await openWith(win, () => file);
  expect(run).toHaveBeenCalledTimes(1);
  if (process.platform === "win32") {
    expect(run.mock.calls[0][0]).toMatch(/System32\\rundll32\.exe$/i);
    expect(run.mock.calls[0][1]).toEqual(["shell32.dll,OpenAs_RunDLL", file]);
  } else {
    expect(run.mock.calls[0].slice(0, 2)).toEqual(
      mac ? ["/usr/bin/open", ["-a", application, file]] : ["/usr/bin/gio", ["launch", application, file]]
    );
  }
});
