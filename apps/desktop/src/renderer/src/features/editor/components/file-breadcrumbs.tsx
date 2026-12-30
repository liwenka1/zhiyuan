import { ItemMenu } from "@/components/app/item-menu";
import { memo, useLayoutEffect, useRef, useState, type Ref, type ReactNode } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { Menu } from "@base-ui/react/menu";
import { ChevronRight, Ellipsis, Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { WorkspaceFileIcon } from "@/components/app/workspace-file-icon";
import { ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu";
import { parentFolderId } from "@/lib/workspace-paths";
import { useFolderStore } from "@/stores";

function Separator() {
  return <ChevronRight aria-hidden className="size-4 shrink-0" strokeWidth={1.6} />;
}

// 按真实宽度从左折叠，保留离文件最近的完整目录。隐藏的段仍参与测量，拉宽时可直接恢复。
function useCollapsedFolders(id: string) {
  const row = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !id.includes("/")) return;
    const folders = Array.from(el.querySelectorAll<HTMLElement>("[data-breadcrumb-folder]"));
    const menu = el.querySelector<HTMLElement>("[data-breadcrumb-menu]")!;
    const file = el.querySelector<HTMLElement>("[aria-current]")!;
    const name = el.querySelector<HTMLElement>("[data-file-stem]")!;
    const symbol = el.querySelector<HTMLElement>("[data-breadcrumb-symbol]")!;
    const measure = () => {
      // 文件名可能已被截断，计算时要补回超出的宽度。
      const fileWidth = file.offsetWidth + name.scrollWidth - name.clientWidth;
      const available = el.clientWidth - symbol.clientWidth - fileWidth;
      const widths = folders.map((folder) => folder.getBoundingClientRect().width);
      let total = widths.reduce((sum, width) => sum + width, 0);
      let count = 0;
      if (total > available) {
        total += menu.offsetWidth;
        for (const width of widths) {
          count++;
          total -= width;
          if (total <= available) break;
        }
      }
      setCollapsed(count);
    };
    const observer = new ResizeObserver(measure);
    for (const item of [el, symbol, file, menu, ...folders]) observer.observe(item);
    measure();
    return () => observer.disconnect();
  }, [id]);
  return { row, collapsed };
}

export const FileBreadcrumbs = memo(function FileBreadcrumbs({
  id,
  menu,
  symbolRef
}: {
  id: string;
  menu: ReactNode;
  symbolRef: Ref<HTMLSpanElement>;
}) {
  const { t } = useTranslation("editor");
  const revealFolder = useFolderStore((state) => state.revealFolder);
  const { row, collapsed } = useCollapsedFolders(id);
  const parts = id.split("/");
  const name = parts.pop()!;
  const dot = name.lastIndexOf(".");
  const stemEnd = dot > 0 ? dot : name.length;
  const folders = parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join("/") }));
  return (
    <nav
      data-file-breadcrumbs
      aria-label={t("filePath")}
      className="text-muted-foreground @container min-w-0 flex-1 px-3 py-1 text-sm select-none @max-[510px]/filebar:pr-1"
    >
      <div ref={row} className="relative flex items-center overflow-hidden whitespace-nowrap">
        {folders.length > 0 && (
          <span
            data-breadcrumb-menu
            className={collapsed ? "flex w-10 shrink-0 items-center" : "invisible absolute w-10"}
          >
            {collapsed > 0 && (
              <Menu.Root key={id} modal={false}>
                <Menu.Trigger
                  aria-label={t("parentFolders")}
                  className="hover:text-foreground flex size-6 items-center justify-center rounded-sm"
                >
                  <Ellipsis aria-hidden className="size-4" />
                </Menu.Trigger>
                <ContextMenuContent side="bottom" alignOffset={0} sideOffset={4} className="max-w-80">
                  {folders.slice(0, collapsed).map(({ label, path }) => (
                    <ContextMenuItem key={path} onClick={() => revealFolder(path)}>
                      <Folder />
                      <bdi className="truncate">{label}</bdi>
                    </ContextMenuItem>
                  ))}
                </ContextMenuContent>
                <Separator />
              </Menu.Root>
            )}
          </span>
        )}
        {folders.map(({ label, path }, index) => (
          <span
            key={path}
            data-breadcrumb-folder
            className={index < collapsed ? "invisible absolute flex w-max" : "flex shrink-0 items-center"}
          >
            <button
              type="button"
              className="hover:text-foreground h-7 rounded-sm px-1"
              onClick={() => revealFolder(path)}
            >
              <bdi>{label}</bdi>
            </button>
            <Separator />
          </span>
        ))}
        <Tooltip.Root>
          <ItemMenu items={menu}>
            <Tooltip.Trigger
              type="button"
              aria-current="page"
              className="hover:text-foreground flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1"
              onClick={() => revealFolder(parentFolderId(id), false)}
            >
              <WorkspaceFileIcon id={id} />
              <bdi data-file-name className="flex min-w-0">
                <span data-file-stem className="truncate">
                  {name.slice(0, stemEnd)}
                </span>
                <span className="shrink-0">{name.slice(stemEnd)}</span>
              </bdi>
            </Tooltip.Trigger>
          </ItemMenu>
          <Tooltip.Portal>
            <Tooltip.Positioner className="z-50" side="bottom" sideOffset={5}>
              <Tooltip.Popup className="bg-popover text-popover-foreground max-w-sm rounded-md border px-3 py-2 text-xs break-all shadow-md">
                <bdi>{id}</bdi>
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
        <span
          ref={symbolRef}
          data-breadcrumb-symbol
          className="flex max-w-[40cqw] shrink-0 items-center empty:hidden"
        />
      </div>
    </nav>
  );
});
