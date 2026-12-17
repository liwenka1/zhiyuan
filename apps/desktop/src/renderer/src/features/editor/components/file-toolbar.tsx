import { useEffect, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { EllipsisVertical, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ToolbarHint, WorkspaceToolbar } from "@/components/app/workspace-toolbar";
import { IconButton } from "@/components/ui/button";
import { ContextMenuContent } from "@/components/ui/context-menu";
import { Toggle } from "@/components/ui/toggle";
import { useViewStore } from "@/stores";

interface FileToolbarProps {
  children?: ReactNode;
  menu: ReactNode;
  disabled?: boolean;
}

export function FileToolbar({ children, menu, disabled = false }: FileToolbarProps) {
  const { t } = useTranslation("editor");
  const terminal = useViewStore((state) => state.isTerminalOpen);
  const setTerminal = useViewStore((state) => state.setTerminalOpen);
  const presenting = useViewStore((state) => state.isPresentationMode);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (disabled) return;
    const openMenu = () => setMoreOpen(true);
    window.addEventListener("app:toggle-more-menu", openMenu);
    return () => window.removeEventListener("app:toggle-more-menu", openMenu);
  }, [disabled]);

  return (
    <WorkspaceToolbar>
      {children}
      <ToolbarHint label={t("toolbar.terminal")}>
        <Toggle size="icon-sm" pressed={terminal} onPressedChange={setTerminal} disabled={presenting}>
          <Terminal />
        </Toggle>
      </ToolbarHint>
      <Menu.Root open={moreOpen && !disabled} onOpenChange={setMoreOpen} modal={false}>
        <ToolbarHint label={t("toolbar.more")}>
          <Menu.Trigger render={<IconButton />} disabled={disabled}>
            <EllipsisVertical />
          </Menu.Trigger>
        </ToolbarHint>
        <ContextMenuContent side="bottom" align="end" sideOffset={4} alignOffset={0} className="w-56">
          {menu}
        </ContextMenuContent>
      </Menu.Root>
    </WorkspaceToolbar>
  );
}
