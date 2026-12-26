import { describe, expect, it } from "vitest";
import {
  accentPresets,
  defaultAccent,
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
      expect(parseAccent({ preset: "blue", custom })).toBeNull();
    }
    for (const preset of ["toString", "constructor", "__proto__", 2, "red", null]) {
      expect(parseAccent({ ...defaultAccent, preset })).toBeNull();
    }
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
    for (const choice of preferences) {
      const p = createPalette(theme, choice);
      expect(contrast(p["--primary"], p["--background"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--primary"], p["--selection"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--foreground"], p["--selection"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["--primary"], p["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      expect(p["--primary-hover"]).not.toBe(p["--primary"]);
      expect(contrast(p["--primary-hover"], p["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
