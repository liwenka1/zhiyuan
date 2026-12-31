import type { ReactElement, ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { ActionHint } from "./action-hint";
import { IconButton } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger, useMenuDismissal } from "@/components/ui/context-menu";

/** The trigger owns the menu target. Opening the menu must not activate the row. */
export function ItemMenu({ children, items }: { children: ReactElement; items: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>{items}</ContextMenuContent>
    </ContextMenu>
  );
}

/** The same commands remain discoverable in the active item's toolbar. */
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  const dismissal = useMenuDismissal();
  return (
    <Menu.Root modal={false} {...dismissal}>
      <ActionHint>
        <Menu.Trigger data-item-more aria-label={label} render={<IconButton size="icon-xs" />}>
          <Ellipsis />
        </Menu.Trigger>
      </ActionHint>
      <ContextMenuContent side="bottom" sideOffset={4} align="end" alignOffset={0}>
        {children}
      </ContextMenuContent>
    </Menu.Root>
  );
}
