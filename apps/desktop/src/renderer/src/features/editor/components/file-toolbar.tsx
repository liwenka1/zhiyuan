import { useEffect, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { EllipsisVertical, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { WorkspaceToolbar } from "@/components/app/workspace-toolbar";
import { IconButton } from "@/components/ui/button";
import { ContextMenuCheckboxItem, ContextMenuContent, ContextMenuSeparator } from "@/components/ui/context-menu";
import { useViewStore } from "@/stores";

interface FileToolbarProps {
  children?: ReactNode;
  viewActions?: ReactNode;
  menu: ReactNode;
}

export function FileToolbar({ children, viewActions, menu }: FileToolbarProps) {
  const { t } = useTranslation("editor");
  const terminal = useViewStore((state) => state.isTerminalOpen);
  const setTerminal = useViewStore((state) => state.setTerminalOpen);
  const presenting = useViewStore((state) => state.isPresentationMode);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    const openMenu = () => setMoreOpen(true);
    window.addEventListener("app:toggle-more-menu", openMenu);
    return () => window.removeEventListener("app:toggle-more-menu", openMenu);
  }, []);

  return (
    <WorkspaceToolbar>
      {children}
      <Menu.Root open={moreOpen} onOpenChange={setMoreOpen} modal={false}>
        <Menu.Trigger data-file-more-trigger aria-label={t("toolbar.more")} render={<IconButton />}>
          <EllipsisVertical />
        </Menu.Trigger>
        <ContextMenuContent
          data-file-more-menu
          side="bottom"
          align="end"
          sideOffset={4}
          alignOffset={0}
          className="w-56"
        >
          {viewActions}
          <ContextMenuCheckboxItem checked={terminal} onCheckedChange={setTerminal} disabled={presenting} closeOnClick>
            <Terminal />
            {t("toolbar.terminal")}
          </ContextMenuCheckboxItem>
          {menu && <ContextMenuSeparator />}
          {menu}
        </ContextMenuContent>
      </Menu.Root>
    </WorkspaceToolbar>
  );
}
