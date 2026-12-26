import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAccent, defaultSurface, type ThemeSnapshot } from "../../apps/desktop/src/shared/theme";
import { createPalette } from "../../apps/desktop/src/renderer/src/lib/appearance";

const ipc = vi.hoisted(() => ({
  get: vi.fn<() => Promise<ThemeSnapshot>>(),
  set: vi.fn(),
  setAccent: vi.fn(),
  setSurface: vi.fn(),
  onChanged: vi.fn((_notify: (value: ThemeSnapshot) => void) => vi.fn())
}));
vi.mock("@/ipc", () => ({ themeIpc: ipc }));

import { useThemeStore } from "../../apps/desktop/src/renderer/src/stores/use-theme-store";

const initial: ThemeSnapshot = { theme: "light", themeMode: "system", surface: defaultSurface, accent: defaultAccent };
const dark: ThemeSnapshot = {
  theme: "dark",
  themeMode: "system",
  surface: defaultSurface,
  accent: { ...defaultAccent, preset: "teal" }
};
const applied = new Map<string, string>();
const toggle = vi.fn();

describe("desktop appearance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applied.clear();
    vi.stubGlobal("document", {
      documentElement: {
        classList: { toggle },
        style: { setProperty: (key: string, value: string) => applied.set(key, value) }
      }
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    ipc.get.mockResolvedValue(initial);
    useThemeStore.setState({ ...initial, ready: false });
  });

  afterEach(() => {
    useThemeStore.getState().cleanup();
    vi.unstubAllGlobals();
  });

  it("applies appearance preferences on startup and only displays saved changes", async () => {
    await useThemeStore.getState().initTheme();
    expect(useThemeStore.getState()).toMatchObject({ ...initial, ready: true });
    ipc.set.mockRejectedValueOnce(new Error("disk full"));
    ipc.setSurface.mockRejectedValueOnce(new Error("disk full"));
    await expect(useThemeStore.getState().setSurface({ ...defaultSurface, preset: "warm" })).rejects.toThrow(
      "disk full"
    );
    ipc.setAccent.mockRejectedValueOnce(new Error("disk full"));
    await expect(useThemeStore.getState().setTheme("dark")).rejects.toThrow("disk full");
    await expect(useThemeStore.getState().setAccent(dark.accent)).rejects.toThrow("disk full");
    expect(useThemeStore.getState()).toMatchObject(initial);
    ipc.onChanged.mock.calls[0][0](dark);
    expect(toggle).toHaveBeenLastCalledWith("dark", true);
    expect(useThemeStore.getState()).toMatchObject(dark);
    expect(Object.fromEntries(applied)).toEqual(createPalette("dark", dark.accent));
  });

  it("ignores a stale read after a newer window notification", async () => {
    let finishRead!: (snapshot: ThemeSnapshot) => void;
    ipc.get.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
    const read = useThemeStore.getState().initTheme();
    ipc.onChanged.mock.calls[0][0](dark);
    finishRead(initial);
    await read;
    expect(useThemeStore.getState()).toMatchObject(dark);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("cancels preview to the latest saved color, including after a system mode change", async () => {
    await useThemeStore.getState().initTheme();
    const { previewAccent } = useThemeStore.getState();
    previewAccent("#000000");
    ipc.onChanged.mock.calls[0][0](dark);
    expect(Object.fromEntries(applied)).toEqual(createPalette("dark", { preset: "custom", custom: "#000000" }));
    expect(ipc.setAccent).not.toHaveBeenCalled();
    previewAccent(null);
    expect(Object.fromEntries(applied)).toEqual(createPalette("dark", dark.accent));
    expect(useThemeStore.getState()).toMatchObject(dark);
  });

  it("previews the surface only in this window and restores newer saved choices on cancellation", async () => {
    await useThemeStore.getState().initTheme();
    const { previewSurface } = useThemeStore.getState();
    const next: ThemeSnapshot = { ...dark, surface: { preset: "mist", custom: "#AA2266" } };
    previewSurface("#FFEEDD");
    ipc.onChanged.mock.calls[0][0](next);
    expect(Object.fromEntries(applied)).toEqual(
      createPalette("dark", next.accent, { preset: "custom", custom: "#FFEEDD" })
    );
    expect(ipc.setSurface).not.toHaveBeenCalled();
    previewSurface(null);
    expect(Object.fromEntries(applied)).toEqual(createPalette("dark", next.accent, next.surface));
    expect(useThemeStore.getState()).toMatchObject(next);
  });

  it("unsubscribes on remount and falls back to the system when the first read fails", async () => {
    await useThemeStore.getState().initTheme();
    ipc.get.mockRejectedValueOnce(new Error("no settings"));
    await useThemeStore.getState().initTheme();
    expect(ipc.onChanged.mock.results[0].value).toHaveBeenCalledOnce();
    expect(useThemeStore.getState()).toMatchObject({ ...initial, theme: "dark", ready: true });
  });
});
