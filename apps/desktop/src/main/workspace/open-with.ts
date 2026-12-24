import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { dialog, type BrowserWindow } from "electron";

const run = promisify(execFile);

// The renderer supplies only a workspace file. The application always comes from a native user gesture.
export async function openWith(win: BrowserWindow, validate: () => string): Promise<void> {
  const file = validate();
  if (process.platform === "win32") {
    const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    await run(path.join(system, "rundll32.exe"), ["shell32.dll,OpenAs_RunDLL", file], { windowsHide: true });
    return;
  }

  const mac = process.platform === "darwin";
  const result = await dialog.showOpenDialog(win, {
    defaultPath: mac ? "/Applications" : "/usr/share/applications",
    properties: ["openFile", "dontAddToRecent"],
    filters: [{ name: "Applications", extensions: [mac ? "app" : "desktop"] }]
  });
  if (result.canceled || !result.filePaths.length) return;
  const application = realpathSync.native(result.filePaths[0]);
  if (win.isDestroyed() || validate() !== file) throw new Error("Workspace changed");
  if (mac) {
    if (!application.toLowerCase().endsWith(".app")) throw new Error("Choose an application");
    await run("/usr/bin/open", ["-a", application, file]);
  } else {
    // Never launch an arbitrary .desktop file supplied alongside a document.
    if (!/^\/usr\/(?:local\/)?share\/applications\/[^/]+\.desktop$/.test(application))
      throw new Error("Choose an installed application");
    await run("/usr/bin/gio", ["launch", application, file]);
  }
}
