import { accentPresets, themeSurfaces, type AccentPreference, type Theme } from "@shared/theme";

type RGB = [number, number, number];

export function normalizeHex(input: string): string | null {
  const value = input.trim().replace(/^#/, "");
  if (!/^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value)) return null;
  return "#" + (value.length === 3 ? value.replace(/./g, "$&$&") : value).toUpperCase();
}

function rgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function hex(value: RGB): string {
  return (
    "#" +
    value
      .map((channel) => channel.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function mix(a: RGB, b: RGB, amount: number): RGB {
  return a.map((channel, i) => Math.round(channel + (b[i] - channel) * amount)) as RGB;
}

function luminance(color: RGB) {
  const [r, g, b] = color.map((value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// 只调整显示色。按实际选中底色校验对比度，同时覆盖普通背景和主按钮上的文字。
export function createPalette(theme: Theme, accent: AccentPreference) {
  const dark = theme === "dark";
  const surface = themeSurfaces[theme];
  const background = rgb(surface.background);
  const source = rgb(accent.preset === "custom" ? accent.custom : accentPresets[accent.preset][theme]);
  const target: RGB = dark ? [255, 255, 255] : [0, 0, 0];
  let primary = source;
  let selection = background;
  for (let step = 0; step <= 100; step++) {
    primary = mix(source, target, step / 100);
    selection = mix(background, primary, dark ? 0.18 : 0.11);
    const ratio = (luminance(primary) + 0.05) / (luminance(selection) + 0.05);
    if ((dark ? ratio : 1 / ratio) >= 4.5) break;
  }
  // 接近纯黑或纯白时，继续向同一端加深或提亮会丢失悬停反馈。
  const hoverTarget = primary.every((channel, i) => Math.abs(target[i] - channel) < 80) ? background : target;
  return {
    "--background": surface.background,
    "--foreground": surface.foreground,
    "--primary": hex(primary),
    "--primary-foreground": surface.background,
    "--primary-hover": hex(mix(primary, hoverTarget, 0.12)),
    "--selection": hex(selection)
  };
}

export function applyAppearance(theme: Theme, accent: AccentPreference) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  for (const [key, color] of Object.entries(createPalette(theme, accent))) {
    root.style.setProperty(key, color);
  }
}
