import { ActionHint } from "@/components/app/action-hint";
import { Menu } from "@base-ui/react/menu";
import { Files, Funnel } from "lucide-react";
import { useMemo } from "react";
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
  commonFileKinds,
  fileKinds,
  hasFileFilter,
  modifiedRanges,
  moreFileKinds,
  toggleFileType,
  type FileFilter,
  type FileType
} from "@/lib/file-filter";

export interface FileFilterMenuProps {
  value: FileFilter;
  onChange: (value: FileFilter) => void;
  getTypeCounts: () => Map<FileType, number>;
}

const menuRow = "h-7 py-0 text-[13px]";
const submenuRow = `${menuRow} aria-expanded:bg-accent aria-expanded:text-accent-foreground [&>svg]:ml-0`;
// 避开主菜单的 4px 内边距，让子菜单首项与入口对齐。
const submenuPosition = { sideOffset: 6, alignOffset: -4 };

function TypeOptions({ value, onChange, getTypeCounts }: FileFilterMenuProps) {
  const { t } = useTranslation("note");
  const counts = useMemo(() => getTypeCounts(), [getTypeCounts]);
  const moreCount = moreFileKinds.filter((kind) => value.types.includes(kind)).length;
  const selected = value.types.filter((type) => type.startsWith("."));
  const extensions = [...new Set([...counts.keys(), ...selected])].filter((key) => key.startsWith(".")).sort();
  const total = fileKinds.reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0);
  const item = (type: FileType | "all", label: string) => (
    <ContextMenuCheckboxItem
      key={type}
      data-file-type={type}
      checked={type === "all" ? !value.types.length : value.types.includes(type)}
      closeOnClick={false}
      className="focus:bg-row-hover focus:text-foreground focus-visible:ring-ring aria-checked:text-primary aria-checked:focus:text-primary h-[26px] min-w-0 py-0 pr-7 text-[13px] tracking-normal focus-visible:ring-inset focus-visible:not-hover:ring-1"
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
      <ContextMenuLabel className="py-1">{t("filter.types")}</ContextMenuLabel>
      <div data-file-types>
        {item("all", t("filter.allTypes"))}
        {commonFileKinds.map((kind) => item(kind, t(`filter.${kind}`)))}
      </div>
      <ContextMenuSub>
        <ContextMenuSubTrigger data-file-more-types className={submenuRow}>
          {t("filter.moreTypes")}
          <span className="text-primary ml-auto text-xs tabular-nums">
            {moreCount > 0 && t("filter.selectedCount", { count: moreCount })}
          </span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent
          {...submenuPosition}
          data-file-filter-menu
          data-file-more-types-menu
          className="w-52 max-w-(--available-width)"
        >
          {moreFileKinds.map((kind) => item(kind, t(`filter.${kind}`)))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger data-file-extensions disabled={!extensions.length} className={submenuRow}>
          {t("filter.extension")}
          <span className="text-muted-foreground ml-auto truncate text-xs">
            {selected[0]}
            {selected.length > 1 && ` +${selected.length - 1}`}
          </span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent
          {...submenuPosition}
          data-file-filter-menu
          className="max-h-[min(20rem,var(--available-height))] w-44"
        >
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
      <ActionHint label={[t("filter.label"), description].filter(Boolean).join(" · ")}>
        <Menu.Trigger
          data-file-filter-trigger
          data-filtered={active || undefined}
          aria-label={t("filter.label")}
          aria-description={description || undefined}
          render={<IconButton className="data-filtered:text-primary relative" />}
        >
          <Funnel />
          {active && (
            <span
              aria-hidden="true"
              className="bg-primary pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full"
            />
          )}
        </Menu.Trigger>
      </ActionHint>
      <ContextMenuContent
        data-file-filter-menu
        side="bottom"
        align="start"
        sideOffset={4}
        className="w-58 max-w-(--available-width)"
      >
        <TypeOptions {...props} />
        <ContextMenuSub>
          <ContextMenuSubTrigger data-file-modified className={submenuRow}>
            {t("filter.modified")}
            <span className="text-muted-foreground ml-auto text-xs">{t(`filter.${value.modified}`)}</span>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent {...submenuPosition} data-file-filter-menu>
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
          className={menuRow}
          checked={value.pinnedOnly}
          closeOnClick={false}
          onCheckedChange={(pinnedOnly) => onChange({ ...value, pinnedOnly })}
        >
          {t("filter.pinnedOnly")}
        </ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          data-file-filter-clear
          className={menuRow}
          disabled={!active}
          onClick={() => onChange(allFiles)}
        >
          {t("filter.clear")}
        </ContextMenuItem>
      </ContextMenuContent>
    </Menu.Root>
  );
}
