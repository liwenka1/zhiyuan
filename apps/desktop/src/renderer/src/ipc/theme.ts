import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { AccentPreference, SurfacePreference, ThemeMode } from "@shared";

export const themeIpc = {
  get: async () => unwrapIpcResult(await window.api.theme.get()),
  set: async (mode: ThemeMode) => unwrapIpcResult(await window.api.theme.set(mode)),
  setAccent: async (accent: AccentPreference) => unwrapIpcResult(await window.api.theme.setAccent(accent)),
  setSurface: async (surface: SurfacePreference) => unwrapIpcResult(await window.api.theme.setSurface(surface)),
  onChanged: window.api.theme.onChanged
};
