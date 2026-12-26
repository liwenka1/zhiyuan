import { handleAppIpc } from "../security/app-ipc";
import { themeManager } from "../theme";
import type { AccentPreference, ThemeMode } from "@shared";
import { wrapIpcHandler } from "./ipc-result";

export function registerThemeHandlers(): void {
  handleAppIpc(
    "theme:get",
    wrapIpcHandler(async () => themeManager.getSnapshot(), "THEME_GET_FAILED")
  );
  handleAppIpc(
    "theme:set",
    wrapIpcHandler(async (mode: ThemeMode) => themeManager.setTheme(mode), "THEME_SET_FAILED")
  );
  handleAppIpc(
    "theme:setAccent",
    wrapIpcHandler(async (accent: AccentPreference) => themeManager.setAccent(accent), "THEME_SET_ACCENT_FAILED")
  );
}
