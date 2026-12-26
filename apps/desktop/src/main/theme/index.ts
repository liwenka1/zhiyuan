import { nativeTheme, BrowserWindow } from "electron";
import type { Theme, ThemeMode, AccentPreference, SurfacePreference, ThemeSnapshot } from "@shared";
import { surfaceColors } from "@shared/theme-colors";
import { configManager } from "../config";

class ThemeManager {
  init(): void {
    nativeTheme.themeSource = configManager.getTheme();
    nativeTheme.on("updated", () => {
      if (configManager.getTheme() === "system") this.notifyThemeChange();
    });
  }

  getTheme(mode = configManager.getTheme()): Theme {
    return mode === "system" ? (nativeTheme.shouldUseDarkColors ? "dark" : "light") : mode;
  }

  // 一个快照同时用于首次渲染和跨窗口通知，避免混用切换前后的偏好。
  getSnapshot(): ThemeSnapshot {
    const themeMode = configManager.getTheme();
    return {
      theme: this.getTheme(themeMode),
      themeMode,
      accent: configManager.getAccent(),
      surface: configManager.getSurface()
    };
  }

  setTheme(theme: ThemeMode): void {
    if (theme !== "system" && theme !== "light" && theme !== "dark") throw new Error("Invalid theme mode");
    configManager.setTheme(theme);
    nativeTheme.themeSource = theme;
    this.notifyThemeChange();
  }

  setAccent(accent: AccentPreference): void {
    configManager.setAccent(accent);
    this.notifyThemeChange();
  }

  setSurface(surface: SurfacePreference): void {
    configManager.setSurface(surface);
    this.notifyThemeChange();
  }

  private notifyThemeChange(): void {
    const snapshot = this.getSnapshot();
    const { background, foreground } = surfaceColors(snapshot.theme, snapshot.surface);
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
      window.setBackgroundColor(background);
      if (process.platform === "win32") {
        window.setTitleBarOverlay({ color: background, symbolColor: foreground });
      }
      window.webContents.send("theme:changed", snapshot);
    }
  }
}

export const themeManager = new ThemeManager();
