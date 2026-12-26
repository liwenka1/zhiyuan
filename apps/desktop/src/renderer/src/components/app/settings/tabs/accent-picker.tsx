import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { accentPresets, type AccentPreset } from "@shared/theme";
import { createPalette } from "@/lib/appearance";
import { useThemeStore } from "@/stores";
import { CustomColorPicker } from "./custom-color-picker";

const presets = Object.keys(accentPresets) as AccentPreset[];

export function AccentPicker() {
  const { t } = useTranslation("common");
  const theme = useThemeStore((state) => state.theme);
  const surface = useThemeStore((state) => state.surface);
  const accent = useThemeStore((state) => state.accent);
  const setAccent = useThemeStore((state) => state.setAccent);

  return (
    <div
      role="group"
      aria-label={t("accent.label")}
      className="flex w-full flex-wrap items-center justify-between gap-1 @sm:gap-2 @lg:w-auto @lg:justify-end"
    >
      <div className="flex items-center @sm:gap-0.5">
        {presets.map((preset) => {
          const selected = accent.preset === preset;
          const palette = createPalette(theme, { ...accent, preset }, surface);
          return (
            <button
              type="button"
              key={preset}
              data-accent-preset={preset}
              aria-label={t(`accent.${preset}`)}
              aria-pressed={selected}
              className="focus-visible:outline-ring flex size-7 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
              style={{ color: palette["--primary"] }}
              onClick={() =>
                void setAccent({ ...accent, preset }).catch(() => toast.error(t("settings.themeSaveFailed")))
              }
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-current in-aria-pressed:outline-2 in-aria-pressed:outline-offset-2">
                {selected && <Check className="text-background size-3.5" strokeWidth={3} aria-hidden />}
              </span>
            </button>
          );
        })}
      </div>
      <CustomColorPicker kind="accent" />
    </div>
  );
}
