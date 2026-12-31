import { ActionHint } from "@/components/app/action-hint";
import { Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/button";
import { useViewStore } from "@/stores";

export function TerminalToggle({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation("common");
  const open = useViewStore((state) => state.isTerminalOpen);
  const setOpen = useViewStore((state) => state.setTerminalOpen);
  return (
    <ActionHint shortcut="toggleTerminal" label={open ? t("terminal.hideHint") : undefined}>
      <IconButton
        data-terminal-toggle
        disabled={disabled}
        aria-label={t("settings.shortcutsToggleTerminal")}
        aria-controls="workspace-terminal"
        aria-pressed={open}
        className="text-muted-foreground aria-pressed:bg-selection aria-pressed:text-primary"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        <Terminal />
      </IconButton>
    </ActionHint>
  );
}
