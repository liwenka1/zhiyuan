import { create } from "zustand";
import {
  defaultAccent,
  defaultSurface,
  type SurfacePreference,
  type AccentPreference,
  type ThemeMode,
  type ThemeSnapshot
} from "@shared/theme";
import { themeIpc } from "@/ipc";
import { applyAppearance } from "@/lib/appearance";

interface ThemeState extends ThemeSnapshot {
  ready: boolean;
  setTheme: (mode: ThemeMode) => Promise<void>;
  setAccent: (accent: AccentPreference) => Promise<void>;
  setSurface: (surface: SurfacePreference) => Promise<void>;
  previewSurface: (color: string | null) => void;
  previewAccent: (color: string | null) => void;
  initTheme: () => Promise<void>;
  cleanup: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => {
  let unsubscribe: (() => void) | undefined;
  let accentPreview: string | null = null;
  let surfacePreview: string | null = null;

  function render({ theme, accent, surface }: ThemeSnapshot) {
    applyAppearance(
      theme,
      accentPreview ? { preset: "custom", custom: accentPreview } : accent,
      surfacePreview ? { preset: "custom", custom: surfacePreview } : surface
    );
  }

  function receive(snapshot: ThemeSnapshot) {
    render(snapshot);
    set({ ...snapshot, ready: true });
  }

  return {
    theme: "light",
    themeMode: "system",
    surface: defaultSurface,
    accent: defaultAccent,
    ready: false,

    // 只接收主进程成功写入后广播的状态。取色器预览仅影响本窗口。
    setTheme: (mode) => themeIpc.set(mode),
    setAccent: (accent) => themeIpc.setAccent(accent),
    setSurface: (surface) => themeIpc.setSurface(surface),
    previewSurface(color) {
      surfacePreview = color;
      render(get());
    },
    previewAccent(color) {
      accentPreview = color;
      render(get());
    },

    async initTheme() {
      unsubscribe?.();
      let notified = false;
      const stop = themeIpc.onChanged((snapshot) => {
        notified = true;
        receive(snapshot);
      });
      unsubscribe = stop;
      const snapshot = await themeIpc.get().catch(
        (): ThemeSnapshot => ({
          theme: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
          themeMode: "system",
          surface: defaultSurface,
          accent: defaultAccent
        })
      );
      if (stop === unsubscribe && !notified) receive(snapshot);
    },

    cleanup() {
      unsubscribe?.();
      unsubscribe = undefined;
      accentPreview = null;
      surfacePreview = null;
    }
  };
});
