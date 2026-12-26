import { Menu } from "@base-ui/react/menu";
import { Funnel } from "lucide-react";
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

function TypeOptions({ value, onChange, getTypeCounts }: FileFilterMenuProps) {
  const { t } = useTranslation("note");
  const counts = useMemo(() => getTypeCounts(), [getTypeCounts]);
  const selected = value.types.filter((type) => type.startsWith("."));
  const extensions = [...new Set([...counts.keys(), ...selected])].filter((key) => key.startsWith(".")).sort();
  const item = (type: FileType, label: string) => (
    <ContextMenuCheckboxItem
      key={type}
      data-file-type={type}
      checked={value.types.includes(type)}
      closeOnClick={false}
      onCheckedChange={() => onChange({ ...value, types: toggleFileType(value.types, type) })}
    >
      <FileTypeIcon type={type} />
      {label}
      <span className="text-muted-foreground ml-auto text-xs tabular-nums">{counts.get(type) ?? 0}</span>
    </ContextMenuCheckboxItem>
  );

  return (
    <ContextMenuGroup>
      <ContextMenuLabel>{t("filter.types")}</ContextMenuLabel>
      <ContextMenuCheckboxItem
        data-file-type="all"
        checked={!value.types.length}
        closeOnClick={false}
        onCheckedChange={() => onChange({ ...value, types: [] })}
      >
        {t("filter.allTypes")}
      </ContextMenuCheckboxItem>
      {fileKinds.map((kind) => item(kind, t(`filter.${kind}`)))}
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
      <ContextMenuContent data-file-filter-menu side="bottom" align="start" sideOffset={4} className="w-52">
        <TypeOptions {...props} />
        <ContextMenuSeparator />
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
