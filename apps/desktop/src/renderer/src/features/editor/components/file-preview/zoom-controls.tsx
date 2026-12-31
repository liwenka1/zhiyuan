import { ActionHint } from "@/components/app/action-hint";
import { useTranslation } from "react-i18next";
import { ChevronDown, Check, Maximize, Minus, Plus } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { Button, IconButton } from "@/components/ui/button";

interface ZoomProps {
  value: number | null;
  fitWidth?: boolean;
  disabled?: boolean;
  min: boolean;
  max: boolean;
  step: (direction: 1 | -1) => void;
  change: (value: number | null) => void;
}

export function ZoomControls({ value, fitWidth, disabled, min, max, change, step }: ZoomProps) {
  const { t } = useTranslation("note");
  const fit = fitWidth ? t("fileView.fit") : t("editor:image.fit");
  const label =
    value === null
      ? t(fitWidth ? "fileView.width" : "fileView.auto")
      : value < 0.01
        ? "<1%"
        : Math.round(value * 100) + "%";
  const collapse = fitWidth ? "@max-[610px]/filebar:hidden" : "";
  return (
    <>
      <ActionHint>
        <IconButton
          className={collapse}
          disabled={disabled || min}
          aria-label={t("fileView.smaller")}
          onClick={() => step(-1)}
        >
          <Minus />
        </IconButton>
      </ActionHint>
      <Menu.Root modal={false}>
        <Menu.Trigger
          data-preview-zoom
          aria-label={t("fileView.zoom") + " · " + (value === null ? fit : label)}
          disabled={disabled}
          render={<Button size="sm" variant="ghost" className="h-7 min-w-16 gap-1 px-1.5 text-xs tabular-nums" />}
        >
          {label}
          <ChevronDown className="text-muted-foreground size-3" />
        </Menu.Trigger>
        <ContextMenuContent side="bottom" align="end" sideOffset={4} alignOffset={0} className="min-w-40">
          {fitWidth && (
            <>
              <ContextMenuItem disabled={min} onClick={() => step(-1)}>
                <Minus />
                {t("fileView.smaller")}
              </ContextMenuItem>
              <ContextMenuItem disabled={max} onClick={() => step(1)}>
                <Plus />
                {t("fileView.larger")}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          {[null, 0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((scale) => (
            <ContextMenuItem key={scale ?? "fit"} data-zoom-option={scale ?? "fit"} onClick={() => change(scale)}>
              {scale === null ? fit : scale === 1 ? t("editor:image.actualSize") : scale * 100 + "%"}
              {value === scale && <Check className="text-primary ml-auto" />}
            </ContextMenuItem>
          ))}
        </ContextMenuContent>
      </Menu.Root>
      <ActionHint>
        <IconButton
          className={collapse}
          disabled={disabled || max}
          aria-label={t("fileView.larger")}
          onClick={() => step(1)}
        >
          <Plus />
        </IconButton>
      </ActionHint>
      <ActionHint>
        <IconButton className={collapse} disabled={disabled} aria-label={fit} onClick={() => change(null)}>
          <Maximize />
        </IconButton>
      </ActionHint>
    </>
  );
}
