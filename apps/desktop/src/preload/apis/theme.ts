import { ipcRenderer } from "electron";
import type { AccentPreference, SurfacePreference, ThemeSnapshot, ThemeMode, IpcResultDTO } from "@shared";

export const themeApi = {
  get: (): Promise<IpcResultDTO<ThemeSnapshot>> => ipcRenderer.invoke("theme:get"),
  set: (mode: ThemeMode): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("theme:set", mode),
  setAccent: (accent: AccentPreference): Promise<IpcResultDTO<void>> => ipcRenderer.invoke("theme:setAccent", accent),
  setSurface: (surface: SurfacePreference): Promise<IpcResultDTO<void>> =>
    ipcRenderer.invoke("theme:setSurface", surface),
  onChanged: (callback: (snapshot: ThemeSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: ThemeSnapshot) => callback(snapshot);
    ipcRenderer.on("theme:changed", listener);
    return () => ipcRenderer.removeListener("theme:changed", listener);
  }
};
