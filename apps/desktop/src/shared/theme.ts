/**
 * 共享类型定义
 * 供主进程、渲染进程和 preload 使用
 */

/**
 * 应用主题：只有浅色和深色两种
 */
export type Theme = "light" | "dark";

/**
 * 主题模式：支持跟随系统
 */
export type ThemeMode = Theme | "system";

export const themeSurfaces = {
  light: { background: "#FFFFFF", foreground: "#3B3B3B" },
  dark: { background: "#1F1F1F", foreground: "#CCCCCC" }
} as const;

export const accentPresets = {
  blue: { light: "#005FB8", dark: "#61AAFA" },
  teal: { light: "#16847B", dark: "#48BCB1" },
  green: { light: "#478141", dark: "#81BE68" },
  purple: { light: "#7953BE", dark: "#AE94F7" },
  pink: { light: "#BC4A7D", dark: "#EB86B5" },
  orange: { light: "#C15C1B", dark: "#EC995C" }
} as const;

export type AccentPreset = keyof typeof accentPresets;
export interface AccentPreference {
  preset: AccentPreset | "custom";
  // 保留上一次自定义原色，切换预设和明暗模式不会覆盖它。
  custom: string;
}

export const defaultAccent: AccentPreference = { preset: "blue", custom: accentPresets.blue.light };

export interface ThemeSnapshot {
  theme: Theme;
  themeMode: ThemeMode;
  accent: AccentPreference;
}

export function parseAccent(value: unknown): AccentPreference | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { preset, custom } = value as Partial<AccentPreference>;
  if (typeof preset !== "string" || (preset !== "custom" && !Object.hasOwn(accentPresets, preset))) return null;
  if (typeof custom !== "string" || !/^#[\da-f]{6}$/i.test(custom)) return null;
  return { preset, custom: custom.toUpperCase() };
}

/**
 * 主题颜色配置
 * 作为 CSS 变量的语义映射表
 */
export const ThemeColors = {
  background: "--background",
  foreground: "--foreground",
  card: "--card",
  cardForeground: "--card-foreground",
  popover: "--popover",
  popoverForeground: "--popover-foreground",
  primary: "--primary",
  primaryHover: "--primary-hover",
  primaryForeground: "--primary-foreground",
  secondary: "--secondary",
  secondaryForeground: "--secondary-foreground",
  muted: "--muted",
  mutedForeground: "--muted-foreground",
  accent: "--accent",
  accentForeground: "--accent-foreground",
  destructive: "--destructive",
  destructiveForeground: "--destructive-foreground",
  border: "--border",
  input: "--input",
  ring: "--ring",
  selection: "--selection",
  rowHover: "--row-hover",
  textSelection: "--text-selection",
  divider: "--divider",
  tertiaryForeground: "--tertiary-foreground",
  link: "--link",
  highlight: "--highlight",
  editorTitle: "--editor-title",
  editorLink: "--editor-link",
  editorList: "--editor-list"
} as const;
