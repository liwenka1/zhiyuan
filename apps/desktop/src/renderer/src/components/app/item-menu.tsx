import type { ReactElement, ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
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
      <Menu.Trigger data-item-more render={<IconButton size="icon-xs" aria-label={label} title={label} />}>
        <Ellipsis />
      </Menu.Trigger>
      <ContextMenuContent side="bottom" sideOffset={4} align="end" alignOffset={0}>
        {children}
      </ContextMenuContent>
    </Menu.Root>
  );
}
