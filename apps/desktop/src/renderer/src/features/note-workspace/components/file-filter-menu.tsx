import { Menu } from "@base-ui/react/menu";
import { Funnel, Pin, X } from "lucide-react";
import { useMemo, type Ref } from "react";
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

export function FileFilterSummary({ value, onChange }: Pick<FileFilterMenuProps, "value" | "onChange">) {
  const { t } = useTranslation("note");
  if (!hasFileFilter(value)) return null;
  const types = value.types.map((type) => (type.startsWith(".") ? type : t(`filter.${type}`)));
  const range = value.modified !== "any" ? t(`filter.${value.modified}`) : null;
  const typeLimit = range || value.pinnedOnly ? 1 : 2;
  const typeLabel = types.length > typeLimit ? t("filter.typeCount", { count: types.length }) : types.join(" / ");

  return (
    <div
      data-file-filter-summary
      className="bg-selection text-primary mx-2 mb-1.5 flex h-6.5 max-w-[calc(100%-1rem)] shrink-0 items-center gap-1 self-start rounded-full pr-px pl-2.5 text-xs"
    >
      <span role="status" className="sr-only">
        {[...types, range, value.pinnedOnly && t("filter.pinnedOnly")].filter(Boolean).join(" · ")}
      </span>
      <div
        aria-hidden
        className="flex min-w-0 flex-1 items-center gap-1.5 whitespace-nowrap @max-[240px]/notes:gap-1 @max-[240px]/notes:text-[11px] @max-[240px]/notes:tracking-normal"
      >
        {typeLabel && <span className="truncate">{typeLabel}</span>}
        {typeLabel && range && <span>·</span>}
        {range && <span>{range}</span>}
        {value.pinnedOnly &&
          (typeLabel || range ? (
            <>
              <span className="@max-[240px]/notes:hidden">·</span>
              <Pin className="size-3 shrink-0" />
              <span className="@max-[280px]/notes:hidden">{t("filter.pinnedOnly")}</span>
            </>
          ) : (
            <span>{t("filter.pinnedOnly")}</span>
          ))}
      </div>
      <button
        type="button"
        data-file-filter-reset
        aria-label={t("filter.clear")}
        className="hover:bg-primary/10 focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-1"
        onClick={() => onChange(allFiles)}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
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

export function FileFilterMenu({ ref, ...props }: FileFilterMenuProps & { ref?: Ref<HTMLButtonElement> }) {
  const { value, onChange } = props;
  const { t } = useTranslation("note");
  const active = hasFileFilter(value);
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        ref={ref}
        data-file-filter-trigger
        data-filtered={active || undefined}
        aria-label={t("filter.label")}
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
