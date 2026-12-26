import { describe, expect, it } from "vitest";
import {
  accentPresets,
  defaultAccent,
  defaultSurface,
  parseSurface,
  surfacePresets,
  type SurfacePreference,
  parseAccent,
  type AccentPreset,
  type AccentPreference
} from "../../apps/desktop/src/shared/theme";
import { createPalette, normalizeHex } from "../../apps/desktop/src/renderer/src/lib/appearance";

function contrast(a: string, b: string) {
  const luminance = (hex: string) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const v = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
      return sum + weight * (v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0.05);
  const ratio = luminance(a) / luminance(b);
  return Math.max(ratio, 1 / ratio);
}

describe("accent validation and appearance", () => {
  it("expands user hex values but requires a canonical stored color", () => {
    expect(normalizeHex(" #aBc ")).toBe("#AABBCC");
    expect(normalizeHex("ddeeff")).toBe("#DDEEFF");
    expect(parseAccent({ preset: "custom", custom: "#abcDEF", extra: 4 })).toEqual({
      preset: "custom",
      custom: "#ABCDEF"
    });
    for (const custom of ["", "#", "#fff0", "#12", "ff", "var(--primary)", "#00000000", "url(x)", "#zzzzzz"]) {
      expect(normalizeHex(custom)).toBeNull();
      expect(parseSurface({ preset: "custom", custom })).toBeNull();
      expect(parseAccent({ preset: "blue", custom })).toBeNull();
    }
    expect(parseSurface({ preset: "warm", custom: "#fedcba" })).toEqual({ preset: "warm", custom: "#FEDCBA" });
    expect(parseSurface({ preset: "pink", custom: "#FEDCBA" })).toBeNull();
    for (const preset of ["toString", "constructor", "__proto__", 2, "red", null]) {
      expect(parseAccent({ ...defaultAccent, preset })).toBeNull();
      expect(parseSurface({ ...defaultSurface, preset })).toBeNull();
    }
  });

  it.each(["light", "dark"] as const)("restores each distinct background preset in %s mode", (theme) => {
    const backgrounds = new Set<string>();
    for (const preset of surfacePresets) {
      const preference = { preset, custom: "#A1B2C3" };
      expect(parseSurface(preference)).toEqual(preference);
      const palette = createPalette(theme, defaultAccent, preference);
      backgrounds.add(palette["--background"]);
      const panels = [palette["--sidebar"], palette["--background"], palette["--canvas"]];
      expect(new Set(panels).size).toBe(preset === "neutral" ? 1 : 3);
      expect(contrast(palette["--canvas"], palette["--content-foreground"])).toBeGreaterThanOrEqual(4.5);
    }
    expect(backgrounds.size).toBe(surfacePresets.length);
  });

  it.each(["light", "dark"] as const)("keeps control and selected text readable in %s mode", (theme) => {
    const preferences: AccentPreference[] = (Object.keys(accentPresets) as AccentPreset[]).map((preset) => ({
      ...defaultAccent,
      preset
    }));
    for (const custom of [
      "#000000",
      "#FFFFFF",
      "#FFFF00",
      "#111111",
      "#CCCCCC",
      "#0000FF",
      "#FF0000",
      "#55FF00",
      "#808080",
      "#F9FBFE"
    ]) {
      preferences.push({ preset: "custom", custom });
    }
    const surfaces: SurfacePreference[] = surfacePresets.map((preset) => ({ ...defaultSurface, preset }));
    for (const { custom } of preferences) surfaces.push({ preset: "custom", custom });
    const original = createPalette(theme, defaultAccent);
    for (const surface of surfaces) {
      const base = createPalette(theme, defaultAccent, surface);
      for (const choice of preferences) {
        const p = createPalette(theme, choice, surface);
        for (const token of [
          "--background",
          "--sidebar",
          "--canvas",
          "--border",
          "--foreground",
          "--muted-foreground"
        ] as const) {
          expect(p[token]).toBe(base[token]);
        }
        expect(p["--content-foreground"]).toBe(original["--content-foreground"]);
        expect(p["--content-muted-foreground"]).toBe(original["--content-muted-foreground"]);
        for (const bg of [
          "--background",
          "--sidebar",
          "--canvas",
          "--muted",
          "--secondary",
          "--card",
          "--selection"
        ] as const) {
          for (const fg of ["--primary", "--foreground", "--muted-foreground"] as const) {
            expect(
              contrast(p[fg], p[bg]),
              [theme, surface.preset, surface.custom, choice.custom, fg, bg].join(" ")
            ).toBeGreaterThanOrEqual(4.5);
          }
        }

        expect(contrast(p["--primary"], p["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
        expect(p["--primary-hover"]).not.toBe(p["--primary"]);
        expect(contrast(p["--primary-hover"], p["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
