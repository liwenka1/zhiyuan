import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { AccentPreference, ThemeMode } from "@shared";

export const themeIpc = {
  get: async () => unwrapIpcResult(await window.api.theme.get()),
  set: async (mode: ThemeMode) => unwrapIpcResult(await window.api.theme.set(mode)),
  setAccent: async (accent: AccentPreference) => unwrapIpcResult(await window.api.theme.setAccent(accent)),
  onChanged: window.api.theme.onChanged
};
