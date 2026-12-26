import { beforeEach, expect, it, vi } from "vitest";
import { defaultAccent, defaultSurface } from "../../apps/desktop/src/shared/theme";

const { saved, nativeTheme, windows } = vi.hoisted(() => ({
  saved: new Map<string, unknown>(),
  nativeTheme: { shouldUseDarkColors: false, themeSource: "system", on: vi.fn() },
  windows: [0, 1].map(() => ({
    isDestroyed: vi.fn(() => false),
    setBackgroundColor: vi.fn(),
    webContents: { send: vi.fn(), isDestroyed: () => false },
    setTitleBarOverlay: vi.fn()
  }))
}));

vi.mock("electron-store", () => ({
  default: class {
    get(key: string) {
      return saved.get(key);
    }
    set(key: string, value: unknown) {
      saved.set(key, value);
    }
  }
}));
vi.mock("electron", () => ({ nativeTheme, BrowserWindow: { getAllWindows: () => windows }, safeStorage: {} }));
import { themeManager } from "../../apps/desktop/src/main/theme";

beforeEach(() => {
  vi.clearAllMocks();
  nativeTheme.shouldUseDarkColors = false;
  saved.clear();
});

it("preserves the old mode, rejects invalid colors before writing, and recovers corrupt data", () => {
  saved.set("theme", "dark");
  expect(themeManager.getSnapshot()).toEqual({
    theme: "dark",
    themeMode: "dark",
    accent: defaultAccent,
    surface: defaultSurface
  });
  saved.set("surface", { preset: "blue", custom: "#111111" });
  expect(themeManager.getSnapshot().surface).toEqual(defaultSurface);
  expect(() => themeManager.setSurface({ preset: "custom", custom: "var(--primary)" })).toThrow();
  saved.set("accent", { custom: "url(file:...)", preset: "custom" });
  expect(themeManager.getSnapshot().accent).toEqual(defaultAccent);
  expect(() => themeManager.setAccent({ preset: "custom", custom: "#123" })).toThrow();
  expect(() => themeManager.setTheme("unknown" as never)).toThrow();
  expect(saved.get("theme")).toBe("dark");
  expect(windows[0].webContents.send).not.toHaveBeenCalled();
});

it("keeps the original color through system changes and updates every open window", () => {
  themeManager.init();
  themeManager.setSurface({ preset: "mist", custom: "#aabbcc" });
  const surface = { preset: "mist", custom: "#AABBCC" };
  expect(saved.get("surface")).toEqual(surface);
  expect(themeManager.getSnapshot().accent).toEqual(defaultAccent);
  themeManager.setAccent({ preset: "custom", custom: "#fee456" });
  const accent = { preset: "custom", custom: "#FEE456" };
  expect(saved.get("accent")).toEqual(accent);
  const updated = nativeTheme.on.mock.calls[0][1];
  nativeTheme.shouldUseDarkColors = true;
  updated();
  for (const win of windows) {
    expect(win.webContents.send).toHaveBeenLastCalledWith("theme:changed", {
      theme: "dark",
      themeMode: "system",
      accent,
      surface
    });
    expect(win.setBackgroundColor).toHaveBeenLastCalledWith("#212B38");
  }
  themeManager.setTheme("light");
  updated();
  expect(nativeTheme.themeSource).toBe("light");
  expect(windows[1].webContents.send).toHaveBeenCalledTimes(4);
  expect(themeManager.getSnapshot()).toEqual({ theme: "light", themeMode: "light", accent, surface });
});
