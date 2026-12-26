import { Check, Pipette } from "lucide-react";
import { useId, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { accentPresets, defaultAccent, type AccentPreference, type AccentPreset } from "@shared/theme";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { createPalette, normalizeHex } from "@/lib/appearance";
import { useThemeStore } from "@/stores";

const presets = Object.keys(accentPresets) as AccentPreset[];

export function AccentPicker() {
  const { t } = useTranslation("common");
  const theme = useThemeStore((state) => state.theme);
  const accent = useThemeStore((state) => state.accent);
  const setAccent = useThemeStore((state) => state.setAccent);
  const preview = useThemeStore((state) => state.previewAccent);
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const color = draft === null ? null : normalizeHex(draft);
  const customActive = accent.preset === "custom";

  // 只在输入有效值后预览。关闭弹层、切换设置页或离开设置都撤销预览。
  useLayoutEffect(() => () => preview(null), [preview]);

  function updateDraft(value: string | null) {
    setDraft(value);
    preview(value === null ? null : normalizeHex(value));
  }

  async function save(next: AccentPreference) {
    try {
      await setAccent(next);
      updateDraft(null);
    } catch {
      toast.error(t("settings.themeSaveFailed"));
    }
  }

  return (
    <div
      role="group"
      aria-label={t("accent.label")}
      className="flex flex-wrap items-center gap-1 @sm:gap-2 @lg:justify-end"
    >
      <div className="flex items-center @sm:gap-0.5">
        {presets.map((preset) => {
          const selected = accent.preset === preset;
          const palette = createPalette(theme, { ...accent, preset });
          return (
            <button
              type="button"
              key={preset}
              data-accent-preset={preset}
              aria-label={t(`accent.${preset}`)}
              aria-pressed={selected}
              className="focus-visible:outline-ring flex size-7 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
              style={{ color: palette["--primary"] }}
              onClick={() => void save({ ...accent, preset })}
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-current in-aria-pressed:outline-2 in-aria-pressed:outline-offset-2">
                {selected && <Check className="text-background size-3.5" strokeWidth={3} aria-hidden />}
              </span>
            </button>
          );
        })}
      </div>
      <Popover
        open={draft !== null}
        onOpenChange={(open) => {
          if (open) setDraft(accent.custom);
          else updateDraft(null);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            data-accent-custom
            variant="outline"
            size="sm"
            className="aria-pressed:border-primary aria-pressed:text-primary h-8 gap-1.5 text-xs @max-sm:[&_svg]:hidden"
            aria-pressed={customActive}
          >
            {customActive ? <Check aria-hidden className="size-3.5" /> : <Pipette aria-hidden className="size-3.5" />}
            {t("accent.custom")}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 gap-3">
          <PopoverTitle>{t("accent.customTitle")}</PopoverTitle>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (color) void save({ preset: "custom", custom: color });
            }}
          >
            <div className="flex items-center gap-2">
              <span className="border-input focus-within:outline-ring relative h-9 w-12 shrink-0 rounded-md border p-1 focus-within:outline-2">
                <span className="block size-full rounded-sm" style={{ backgroundColor: color ?? accent.custom }} />
                <input
                  type="color"
                  aria-label={t("accent.choose")}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  value={color ?? accent.custom}
                  onChange={(event) => updateDraft(event.currentTarget.value.toUpperCase())}
                />
              </span>
              <Input
                data-accent-hex
                aria-label={t("accent.hex")}
                aria-describedby={inputId}
                aria-invalid={!color}
                placeholder="#005FB8"
                className="font-mono"
                autoComplete="off"
                spellCheck={false}
                value={draft ?? accent.custom}
                onChange={(event) => updateDraft(event.currentTarget.value)}
              />
            </div>
            <p id={inputId} className={color ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
              {color ? t("accent.adaptive") : t("accent.invalid")}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="link"
                size="sm"
                type="button"
                data-accent-reset
                className="mr-auto px-0 text-xs"
                onClick={() => void save(defaultAccent)}
              >
                {t("accent.reset")}
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => updateDraft(null)}>
                {t("accent.cancel")}
              </Button>
              <Button type="submit" size="sm" data-accent-apply disabled={!color}>
                {t("accent.apply")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
