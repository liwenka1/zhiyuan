import {
  accentPresets,
  defaultSurface,
  themeSurfaces,
  type AccentPreference,
  type SurfacePreference,
  type Theme
} from "@shared/theme";
import { hex, mix, rgb, surfaceColors, type RGB } from "@shared/theme-colors";

export function normalizeHex(input: string): string | null {
  const value = input.trim().replace(/^#/, "");
  if (!/^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value)) return null;
  return "#" + (value.length === 3 ? value.replace(/./g, "$&$&") : value).toUpperCase();
}

function luminance(color: RGB) {
  const [r, g, b] = color.map((value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function createPalette(theme: Theme, accent: AccentPreference, surface: SurfacePreference = defaultSurface) {
  const dark = theme === "dark";
  const base = themeSurfaces[theme];
  const colors = surfaceColors(theme, surface);
  const background = rgb(colors.background);
  const foreground = rgb(colors.foreground);
  const sidebar = rgb(colors.sidebar);
  const tone = (amount: number) => mix(background, foreground, amount);
  const muted = tone(dark ? 0.07 : 0.04);
  const secondary = dark ? muted : tone(0.13);
  const card = dark ? mix(background, [0, 0, 0], 0.26) : muted;
  const target: RGB = dark ? [255, 255, 255] : [0, 0, 0];
  const source = rgb(accent.preset === "custom" ? accent.custom : accentPresets[accent.preset][theme]);

  // 文字与强调色可能同时出现在不同面板和选中行，按对比度最低的背景校验。
  const worst = dark ? Math.max : Math.min;
  const limit = worst(...[background, sidebar, rgb(colors.canvas), card, muted, secondary].map(luminance));
  function readable(ink: RGB, selection: RGB) {
    const bg = worst(limit, luminance(selection)) + 0.05;
    const fg = luminance(ink) + 0.05;
    return (dark ? fg / bg : bg / fg) >= 4.5;
  }

  const selectionFor = (ink: RGB) => mix(dark ? background : sidebar, ink, dark ? 0.18 : 0.11);
  let primary = source;
  let selection = background;
  for (let step = 0; step <= 100; step++) {
    primary = mix(source, target, step / 100);
    selection = selectionFor(primary);
    if (readable(primary, selection)) break;
  }
  // 用最深或最亮的选中底色校验，切换强调色时次要文字不跟着改变。
  const strongestSelection = selectionFor(target);
  const mutedInk = rgb(colors.mutedForeground);
  let mutedForeground = mutedInk;
  for (let step = 1; step <= 100 && !readable(mutedForeground, strongestSelection); step++) {
    mutedForeground = mix(mutedInk, target, step / 100);
  }
  // 极端明暗色的悬停反馈改向底色过渡。
  const hoverTarget = primary.every((channel, i) => Math.abs(target[i] - channel) < 80) ? background : target;
  return {
    "--background": colors.background,
    "--foreground": colors.foreground,
    "--sidebar": colors.sidebar,
    "--canvas": colors.canvas,
    "--card": hex(card),
    "--secondary": hex(secondary),
    "--muted": hex(muted),
    "--muted-foreground": hex(mutedForeground),
    "--border": hex(secondary),
    "--input": hex(tone(dark ? 0.1 : 0.245)),
    "--primary": hex(primary),
    "--primary-foreground": colors.background,
    "--primary-hover": hex(mix(primary, hoverTarget, 0.12)),
    "--selection": hex(selection),
    "--content-foreground": base.foreground,
    "--content-muted-foreground": base.mutedForeground
  };
}

export function applyAppearance(theme: Theme, accent: AccentPreference, surface: SurfacePreference) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  for (const [key, color] of Object.entries(createPalette(theme, accent, surface))) {
    root.style.setProperty(key, color);
  }
}
