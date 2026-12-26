import { create } from "zustand";
import { defaultAccent, type AccentPreference, type ThemeMode, type ThemeSnapshot } from "@shared/theme";
import { themeIpc } from "@/ipc";
import { applyAppearance } from "@/lib/appearance";

interface ThemeState extends ThemeSnapshot {
  ready: boolean;
  setTheme: (mode: ThemeMode) => Promise<void>;
  setAccent: (accent: AccentPreference) => Promise<void>;
  previewAccent: (color: string | null) => void;
  initTheme: () => Promise<void>;
  cleanup: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => {
  let unsubscribe: (() => void) | undefined;
  let preview: string | null = null;

  function render({ theme, accent }: ThemeSnapshot) {
    applyAppearance(theme, preview ? { preset: "custom", custom: preview } : accent);
  }

  function receive(snapshot: ThemeSnapshot) {
    render(snapshot);
    set({ ...snapshot, ready: true });
  }

  return {
    theme: "light",
    themeMode: "system",
    accent: defaultAccent,
    ready: false,

    // 只接收主进程成功写入后广播的状态。取色器预览仅影响本窗口。
    setTheme: (mode) => themeIpc.set(mode),
    setAccent: (accent) => themeIpc.setAccent(accent),
    previewAccent(color) {
      preview = color;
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
          accent: defaultAccent
        })
      );
      if (stop === unsubscribe && !notified) receive(snapshot);
    },

    cleanup() {
      unsubscribe?.();
      unsubscribe = undefined;
      preview = null;
    }
  };
});
