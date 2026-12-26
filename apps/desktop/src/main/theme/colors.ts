import { themeSurfaces, type Theme } from "@shared";

export function getThemeBackgroundColor(theme: Theme): string {
  return themeSurfaces[theme].background;
}

export function getThemeForegroundColor(theme: Theme): string {
  return themeSurfaces[theme].foreground;
}
