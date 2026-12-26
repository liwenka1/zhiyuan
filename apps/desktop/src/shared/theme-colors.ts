import { themeSurfaces, type SurfacePreference, type Theme } from "./theme";

export type RGB = [number, number, number];

export function rgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function hex(value: RGB) {
  return (
    "#" +
    value
      .map((channel) => channel.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function mix(a: RGB, b: RGB, amount: number): RGB {
  return a.map((channel, i) => Math.round(channel + (b[i] - channel) * amount)) as RGB;
}

// 浅色保留高光，深色保留暗部。按同一比例压缩通道差值，保留色相，避免大面积高饱和色。
function customBackground(source: RGB, dark: boolean): RGB {
  const min = Math.min(...source);
  const max = Math.max(...source);
  const edge = dark ? min : max;
  const anchor = dark ? Math.min(34, Math.max(18, edge)) : Math.max(244, edge);
  const scale = Math.min(1, 20 / Math.max(1, max - min));
  return source.map((channel) => Math.round(anchor + (channel - edge) * scale)) as RGB;
}

// 每组预设分别定义两种明暗模式下的三栏背景和界面文字，文稿颜色保持独立。
const surfacePalettes = {
  warm: {
    light: {
      background: "#FAF7F0",
      sidebar: "#F5F0E7",
      canvas: "#FFFDF8",
      foreground: "#493F36",
      mutedForeground: "#695E50"
    },
    dark: {
      background: "#2E2925",
      sidebar: "#282421",
      canvas: "#23211F",
      foreground: "#E1D9CF",
      mutedForeground: "#B9AFA5"
    }
  },
  mist: {
    light: {
      background: "#F1F5FA",
      sidebar: "#EAF0F7",
      canvas: "#FAFCFF",
      foreground: "#324259",
      mutedForeground: "#516479"
    },
    dark: {
      background: "#212B38",
      sidebar: "#1D2631",
      canvas: "#1D222A",
      foreground: "#D4DCE9",
      mutedForeground: "#ACBACB"
    }
  },
  sage: {
    light: {
      background: "#F0F7F1",
      sidebar: "#E3EFE6",
      canvas: "#F9FCFA",
      foreground: "#34544A",
      mutedForeground: "#4E675C"
    },
    dark: {
      background: "#222F29",
      sidebar: "#1B2421",
      canvas: "#18211D",
      foreground: "#D4E5DA",
      mutedForeground: "#A8BFB2"
    }
  },
  lilac: {
    light: {
      background: "#F3EFFB",
      sidebar: "#EBE7F5",
      canvas: "#FCFBFF",
      foreground: "#514265",
      mutedForeground: "#615773"
    },
    dark: {
      background: "#302B40",
      sidebar: "#292436",
      canvas: "#211E2B",
      foreground: "#DDD6EB",
      mutedForeground: "#BDB2D0"
    }
  },
  rose: {
    light: {
      background: "#FCF0F3",
      sidebar: "#F5E7EB",
      canvas: "#FFFAFB",
      foreground: "#633D4C",
      mutedForeground: "#735462"
    },
    dark: {
      background: "#3B2B32",
      sidebar: "#302327",
      canvas: "#271E22",
      foreground: "#EBD7DC",
      mutedForeground: "#C7B0BA"
    }
  }
};

// 窗口创建、原生标题栏和渲染进程共用这组底色。
export function surfaceColors(theme: Theme, surface: SurfacePreference) {
  const base = themeSurfaces[theme];
  if (surface.preset === "neutral") return { ...base, sidebar: base.background, canvas: base.background };
  if (surface.preset !== "custom") return surfacePalettes[surface.preset][theme];

  const dark = theme === "dark";
  const background = customBackground(rgb(surface.custom), dark);
  const tint = (ink: string) => hex(mix(rgb(ink), background, 0.065));
  return {
    background: hex(background),
    sidebar: hex(mix(background, [0, 0, 0], dark ? 0.12 : 0.035)),
    canvas: hex(mix(background, rgb(base.background), 0.68)),
    foreground: tint(base.foreground),
    mutedForeground: tint(base.mutedForeground)
  };
}
