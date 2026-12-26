import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { surfacePresets, type SurfacePreset } from "@shared/theme";
import { createPalette } from "@/lib/appearance";
import { useThemeStore } from "@/stores";
import { CustomColorPicker } from "./custom-color-picker";

function SurfaceSample({ preset }: { preset: SurfacePreset }) {
  const theme = useThemeStore((state) => state.theme);
  const accent = useThemeStore((state) => state.accent);
  const surface = useThemeStore((state) => state.surface);
  const p = createPalette(theme, accent, { ...surface, preset });
  return (
    <svg
      aria-hidden
      viewBox="0 0 60 36"
      className="ring-foreground/15 group-aria-pressed:ring-primary group-hover:ring-foreground/40 group-aria-pressed:group-hover:ring-primary h-9 w-15 overflow-hidden rounded-[5px] ring-1 group-aria-pressed:ring-2"
      fill={p["--foreground"]}
    >
      <rect width="60" height="36" fill={p["--canvas"]} />
      <rect width="14" height="36" fill={p["--sidebar"]} />
      <rect x="14" width="18" height="36" fill={p["--background"]} />
      <path d="M14 0v36M32 0v36" stroke={p["--border"]} />
      <rect x="3" y="6" width="8" height="3" rx="1.5" fill={p["--primary"]} />
      <rect x="16" y="4" width="14" height="8" rx="2" fill={p["--selection"]} />
      <path
        d="M4 14h6M4 20h6M18 8h10M18 17h8M18 25h10M37 14h18M37 19h15M37 24h17"
        stroke={p["--foreground"]}
        opacity=".32"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
      <rect x="36" y="6" width="12" height="3" rx="1.5" opacity=".68" />
    </svg>
  );
}

export function SurfacePicker() {
  const { t } = useTranslation("common");
  const surface = useThemeStore((state) => state.surface);
  const setSurface = useThemeStore((state) => state.setSurface);
  return (
    <div
      role="group"
      aria-label={t("surface.label")}
      className="flex flex-wrap items-center gap-2 @sm:gap-3 @lg:justify-end"
    >
      {surfacePresets.map((preset) => (
        <button
          key={preset}
          type="button"
          data-surface-preset={preset}
          aria-pressed={surface.preset === preset}
          className="group text-muted-foreground hover:text-foreground aria-pressed:text-primary focus-visible:outline-ring flex flex-col items-center gap-1.5 rounded-md py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() =>
            void setSurface({ ...surface, preset }).catch(() => toast.error(t("settings.themeSaveFailed")))
          }
        >
          <SurfaceSample preset={preset} />
          {t(`surface.${preset}`)}
        </button>
      ))}
      <CustomColorPicker kind="surface" />
    </div>
  );
}
