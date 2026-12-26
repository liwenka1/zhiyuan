import { Menu } from "@base-ui/react/menu";
import { Files, Funnel } from "lucide-react";
import { useMemo, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { FileTypeIcon } from "@/components/app/workspace-file-icon";
import { IconButton } from "@/components/ui/button";
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "@/components/ui/context-menu";
import {
  allFiles,
  fileKinds,
  hasFileFilter,
  modifiedRanges,
  toggleFileType,
  type FileFilter,
  type FileType
} from "@/lib/file-filter";

export interface FileFilterMenuProps {
  value: FileFilter;
  onChange: (value: FileFilter) => void;
  getTypeCounts: () => Map<FileType, number>;
}

// 只有类型区域是双列，子菜单和其余菜单项仍使用原生的纵向导航。
function navigateTypes(event: KeyboardEvent<HTMLDivElement>) {
  if (!event.key.startsWith("Arrow") || event.altKey || event.metaKey || event.ctrlKey) return;
  const cells = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-file-type]"));
  const index = cells.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  const column = index % 2;
  let next: HTMLElement | undefined;
  if (event.key === "ArrowLeft") next = cells[index - column];
  if (event.key === "ArrowRight") next = cells[index + 1 - column];
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    const down = event.key === "ArrowDown";
    next = cells[index + (down ? 2 : -2)];
    if (!next) {
      const menu = event.currentTarget.closest("[data-file-filter-menu]");
      const rest = menu?.querySelectorAll<HTMLElement>(
        '[role^="menuitem"]:not([data-file-type], [aria-disabled="true"])'
      );
      if (rest?.length) next = rest[down ? 0 : rest.length - 1];
    }
  }
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

function TypeOptions({ value, onChange, getTypeCounts }: FileFilterMenuProps) {
  const { t } = useTranslation("note");
  const counts = useMemo(() => getTypeCounts(), [getTypeCounts]);
  const selected = value.types.filter((type) => type.startsWith("."));
  const extensions = [...new Set([...counts.keys(), ...selected])].filter((key) => key.startsWith(".")).sort();
  const total = fileKinds.reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0);
  const item = (type: FileType | "all", label: string) => (
    <ContextMenuCheckboxItem
      key={type}
      data-file-type={type}
      checked={type === "all" ? !value.types.length : value.types.includes(type)}
      closeOnClick={false}
      className="focus:bg-row-hover focus:text-foreground focus-visible:ring-ring aria-checked:bg-selection aria-checked:text-primary aria-checked:focus:bg-selection aria-checked:focus:text-primary min-w-0 gap-1.5 pr-7 text-[13px] tracking-normal focus-visible:ring-1 focus-visible:ring-inset"
      onCheckedChange={() => onChange({ ...value, types: type === "all" ? [] : toggleFileType(value.types, type) })}
    >
      {type === "all" ? <Files aria-hidden /> : <FileTypeIcon type={type} />}
      <span className="truncate">{label}</span>
      <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
        {type === "all" ? total : (counts.get(type) ?? 0)}
      </span>
    </ContextMenuCheckboxItem>
  );

  return (
    <ContextMenuGroup>
      <ContextMenuLabel>{t("filter.types")}</ContextMenuLabel>
      <div data-file-types className="grid grid-cols-2 gap-x-1 gap-y-0.5" onKeyDown={navigateTypes}>
        {item("all", t("filter.allTypes"))}
        {fileKinds.map((kind) => item(kind, t(`filter.${kind}`)))}
      </div>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger data-file-extensions disabled={!extensions.length} className="[&>svg]:ml-0">
          {t("filter.extension")}
          <span className="text-muted-foreground ml-auto truncate text-xs">
            {selected[0]}
            {selected.length > 1 && ` +${selected.length - 1}`}
          </span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent data-file-filter-menu className="max-h-[min(20rem,var(--available-height))] w-44">
          {extensions.map((ext) => item(ext, ext))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    </ContextMenuGroup>
  );
}

export function FileFilterMenu(props: FileFilterMenuProps) {
  const { value, onChange } = props;
  const { t } = useTranslation("note");
  const active = hasFileFilter(value);
  const description = [
    ...value.types.map((type) => (type.startsWith(".") ? type : t(`filter.${type}`))),
    value.modified !== "any" && t(`filter.${value.modified}`),
    value.pinnedOnly && t("filter.pinnedOnly")
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        data-file-filter-trigger
        data-filtered={active || undefined}
        aria-label={t("filter.label")}
        aria-description={description || undefined}
        render={<IconButton className="data-filtered:text-primary" />}
      >
        <Funnel />
      </Menu.Trigger>
      <ContextMenuContent
        data-file-filter-menu
        side="bottom"
        align="start"
        sideOffset={4}
        className="w-[26rem] max-w-(--available-width)"
      >
        <TypeOptions {...props} />
        <ContextMenuSub>
          <ContextMenuSubTrigger data-file-modified className="[&>svg]:ml-0">
            {t("filter.modified")}
            <span className="text-muted-foreground ml-auto text-xs">{t(`filter.${value.modified}`)}</span>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent data-file-filter-menu>
            <ContextMenuRadioGroup
              aria-label={t("filter.modified")}
              value={value.modified}
              onValueChange={(modified: FileFilter["modified"]) => onChange({ ...value, modified })}
            >
              {modifiedRanges.map((range) => (
                <ContextMenuRadioItem key={range} value={range}>
                  {t(`filter.${range}`)}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuCheckboxItem
          data-file-pinned
          checked={value.pinnedOnly}
          closeOnClick={false}
          onCheckedChange={(pinnedOnly) => onChange({ ...value, pinnedOnly })}
        >
          {t("filter.pinnedOnly")}
        </ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuItem data-file-filter-clear disabled={!active} onClick={() => onChange(allFiles)}>
          {t("filter.clear")}
        </ContextMenuItem>
      </ContextMenuContent>
    </Menu.Root>
  );
}
