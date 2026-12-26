import { Check, Pipette } from "lucide-react";
import { useId, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { defaultAccent, defaultSurface } from "@shared/theme";
import { surfaceColors } from "@shared/theme-colors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { normalizeHex } from "@/lib/appearance";
import { useThemeStore } from "@/stores";

function SurfaceColors({ color }: { color: string }) {
  const { t } = useTranslation("common");
  const theme = useThemeStore((state) => state.theme);
  const palette = surfaceColors(theme, { preset: "custom", custom: color });
  return (
    <div
      className="border-border grid grid-cols-3 overflow-hidden rounded-md border text-center text-xs"
      style={{ color: palette.foreground }}
    >
      {(["sidebar", "background", "canvas"] as const).map((name) => (
        <span key={name} className="py-2" style={{ backgroundColor: palette[name] }}>
          {t(`surface.${name}`)}
        </span>
      ))}
    </div>
  );
}

export function CustomColorPicker({ kind }: { kind: "surface" | "accent" }) {
  const { t } = useTranslation("common");
  const preference = useThemeStore((state) => state[kind]);
  const preview = useThemeStore((state) => (kind === "accent" ? state.previewAccent : state.previewSurface));
  const [draft, setDraft] = useState<{ value: string; sample: string } | null>(null);
  const inputId = useId();
  const color = draft === null ? null : normalizeHex(draft.value);
  const sample = draft?.sample ?? preference.custom;
  const customActive = preference.preset === "custom";

  // 关闭弹层、切换设置页或离开设置都撤销本窗口的预览。
  useLayoutEffect(() => () => preview(null), [preview]);

  function updateDraft(value: string | null) {
    if (value === null) {
      setDraft(null);
      preview(null);
      return;
    }
    // 输入途中保留上一次有效预览，避免色阶和操作按钮跳动。
    const normalized = normalizeHex(value);
    setDraft((current) => ({ value, sample: normalized ?? current?.sample ?? preference.custom }));
    if (normalized) preview(normalized);
  }

  async function save(custom: string | null) {
    const next = custom ? { preset: "custom" as const, custom } : null;
    const { setAccent, setSurface } = useThemeStore.getState();
    try {
      if (kind === "accent") await setAccent(next ?? defaultAccent);
      else await setSurface(next ?? defaultSurface);
      updateDraft(null);
    } catch {
      toast.error(t("settings.themeSaveFailed"));
    }
  }
  return (
    <Popover
      open={draft !== null}
      onOpenChange={(open) => {
        updateDraft(open ? preference.custom : null);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          data-color-custom={kind}
          aria-label={t(`${kind}.customTitle`)}
          variant="outline"
          size="sm"
          className="aria-pressed:border-primary aria-pressed:text-primary h-8 gap-1.5 text-xs @max-sm:[&_svg]:hidden"
          aria-pressed={customActive}
        >
          {customActive ? <Check aria-hidden className="size-3.5" /> : <Pipette aria-hidden className="size-3.5" />}
          {t("color.custom")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={kind === "surface" ? 20 : 4} className="w-72 gap-3">
        <PopoverTitle>{t(`${kind}.customTitle`)}</PopoverTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (color) void save(color);
          }}
        >
          <div className="flex items-center gap-2">
            <span className="border-input focus-within:outline-ring relative h-9 w-12 shrink-0 rounded-md border p-1 focus-within:outline-2">
              <span className="block size-full rounded-sm" style={{ backgroundColor: sample }} />
              <input
                type="color"
                aria-label={t("color.choose")}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
                value={sample}
                onChange={(event) => updateDraft(event.currentTarget.value.toUpperCase())}
              />
            </span>
            <Input
              data-color-hex={kind}
              aria-label={t("color.hex")}
              aria-describedby={inputId}
              aria-invalid={!color}
              placeholder={kind === "accent" ? defaultAccent.custom : defaultSurface.custom}
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              value={draft?.value ?? preference.custom}
              onChange={(event) => updateDraft(event.currentTarget.value)}
            />
          </div>
          {kind === "surface" && <SurfaceColors color={sample} />}
          <p id={inputId} className={color ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
            {color ? t(`${kind}.adaptive`) : t("color.invalid")}
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="link"
              size="sm"
              type="button"
              data-color-reset={kind}
              className="mr-auto px-0 text-xs"
              onClick={() => void save(null)}
            >
              {t("color.reset")}
            </Button>
            <Button variant="ghost" size="sm" type="button" data-color-cancel={kind} onClick={() => updateDraft(null)}>
              {t("color.cancel")}
            </Button>
            <Button type="submit" size="sm" data-color-apply={kind} disabled={!color}>
              {t("color.apply")}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
