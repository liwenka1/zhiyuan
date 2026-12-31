import { useEffect, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Workflow, MessageSquarePlus, Ellipsis, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ActionHint } from "@/components/app/action-hint";
import { WorkspaceToolbar } from "@/components/app/workspace-toolbar";
import { IconButton } from "@/components/ui/button";
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuContent,
  ContextMenuSeparator
} from "@/components/ui/context-menu";
import { openCurrentCollaboration, openReview, useReviewIndicator } from "@/features/collaboration/entry";
import { useViewStore } from "@/stores";

interface FileToolbarProps {
  children?: ReactNode;
  viewActions?: ReactNode;
  menu: ReactNode;
  shareNote?: boolean;
}

export function FileToolbar({ children, viewActions, menu, shareNote = false }: FileToolbarProps) {
  const { t } = useTranslation("editor");
  const { active, pending } = useReviewIndicator();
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
        <ActionHint>
          <Menu.Trigger data-file-more-trigger aria-label={t("toolbar.more")} render={<IconButton />}>
            <Ellipsis />
          </Menu.Trigger>
        </ActionHint>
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
          {shareNote && (
            <ContextMenuItem data-compose-current disabled={presenting} onClick={openCurrentCollaboration}>
              <MessageSquarePlus />
              {t("collaboration.title")}…
            </ContextMenuItem>
          )}
          {active && (
            <ContextMenuItem data-note-collaboration disabled={presenting} onClick={() => openReview()}>
              <Workflow className="text-primary" />
              {t("collaboration.review")}
              {pending > 0 && <span className="text-primary ml-auto text-xs tabular-nums">{pending}</span>}
            </ContextMenuItem>
          )}
          {menu && <ContextMenuSeparator />}
          {menu}
        </ContextMenuContent>
      </Menu.Root>
    </WorkspaceToolbar>
  );
}
