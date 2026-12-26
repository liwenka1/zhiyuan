/**
 * 通用设置 Tab — 主题 & 语言
 */

import { Tooltip } from "@base-ui/react/tooltip";
import { useId } from "react";
import { toast } from "sonner";
import { CircleQuestionMark, Sun, Monitor, Moon } from "lucide-react";
import { useThemeStore, useLanguageStore } from "@/stores";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { ThemeMode } from "@shared";
import { SurfacePicker } from "./surface-picker";
import { AccentPicker } from "./accent-picker";
import { CustomColorPicker } from "./custom-color-picker";
import { SettingRow } from "../shared/setting-row";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/* ---------- 主题分段控件 ---------- */
function ThemeSegmentedControl() {
  const themeMode = useThemeStore((state) => state.themeMode);
  const setTheme = useThemeStore((state) => state.setTheme);
  const { t } = useTranslation("common");

  const options: { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { value: "light", label: t("theme.light"), icon: <Sun className="h-3.5 w-3.5" /> },
    { value: "system", label: t("theme.system"), icon: <Monitor className="h-3.5 w-3.5" /> },
    { value: "dark", label: t("theme.dark"), icon: <Moon className="h-3.5 w-3.5" /> }
  ];

  return (
    <div className="bg-muted/50 inline-flex rounded-lg p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-theme-mode={option.value}
          aria-pressed={themeMode === option.value}
          onClick={() => setTheme(option.value).catch(() => toast.error(t("settings.themeSaveFailed")))}
          className={cn(
            "flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-all",
            themeMode === option.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- 语言下拉选择 ---------- */
const LANGUAGES = [
  { value: "zh", label: "中文" },
  { value: "en", label: "English" }
] as const;

function LanguageSelect() {
  const { language, toggleLanguage } = useLanguageStore();
  const { i18n } = useTranslation();
  const currentLabel = LANGUAGES.find((lang) => lang.value === language)?.label ?? language;

  const handleSelect = (lang: "zh" | "en") => {
    if (lang !== language) {
      toggleLanguage();
      void i18n.changeLanguage(lang);
    }
  };

  return (
    <Select
      value={language}
      onValueChange={(value) => {
        if (!value) return;
        handleSelect(value as "zh" | "en");
      }}
    >
      <SelectTrigger size="sm" className="h-8 min-w-32 rounded-lg px-3 text-xs">
        <SelectValue>{currentLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="min-w-0">
        {LANGUAGES.map((lang) => (
          <SelectItem key={lang.value} value={lang.value}>
            {lang.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ColorLabel({ kind }: { kind: "accent" | "surface" }) {
  const { t } = useTranslation("common");
  const descriptionId = useId();
  const label = t(`${kind}.label`);
  return (
    <span className="flex items-center gap-1">
      {label}
      <Tooltip.Root>
        <Tooltip.Trigger
          type="button"
          delay={300}
          data-color-help={kind}
          aria-label={t("color.helpLabel", { label })}
          aria-describedby={descriptionId}
          className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex size-5 cursor-help items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <CircleQuestionMark aria-hidden className="size-3.5" />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner sideOffset={6} align="start" alignOffset={-10} className="z-50">
            <Tooltip.Popup
              id={descriptionId}
              role="tooltip"
              className="bg-popover text-popover-foreground ring-foreground/10 max-w-64 rounded-md px-3 py-2 text-xs leading-relaxed shadow-md ring-1"
            >
              {t(`${kind}.help`)}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </span>
  );
}

/* ---------- 通用 Tab ---------- */
export function GeneralTab() {
  const { t } = useTranslation("common");

  return (
    <div className="space-y-2">
      <SettingRow label={t("settings.theme")} actionsClassName="@lg:w-auto">
        <ThemeSegmentedControl />
      </SettingRow>
      <SettingRow label={<ColorLabel kind="accent" />} actionsClassName="@lg:w-auto">
        <AccentPicker />
      </SettingRow>
      <SettingRow label={<ColorLabel kind="surface" />} actionsClassName="w-auto @lg:w-auto" footer={<SurfacePicker />}>
        <CustomColorPicker kind="surface" />
      </SettingRow>
      <SettingRow label={t("settings.language")}>
        <LanguageSelect />
      </SettingRow>
    </div>
  );
}
