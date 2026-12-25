import { Menu } from "@base-ui/react/menu";
import { ArrowUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/button";
import {
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator
} from "@/components/ui/context-menu";
import { fileListLayouts, type FileListLayout } from "../hooks/use-file-list-preferences";
import { sortDirections, sortFields, type FileSort } from "../lib/file-sort";

interface FileSortMenuProps {
  sort: FileSort;
  layout: FileListLayout;
  onLayoutChange: (layout: FileListLayout) => void;
  onChange: (sort: FileSort) => void;
}

export function FileSortMenu({ sort, onChange, layout, onLayoutChange }: FileSortMenuProps) {
  const { t } = useTranslation("note");
  const section = <T extends string>(label: string, choices: readonly T[], value: T, onSelect: (choice: T) => void) => (
    <ContextMenuRadioGroup render={<ContextMenuGroup />} value={value} onValueChange={onSelect}>
      <ContextMenuLabel>{label}</ContextMenuLabel>
      {choices.map((choice) => (
        <ContextMenuRadioItem key={choice} value={choice}>
          {t(`sort.${choice}`)}
        </ContextMenuRadioItem>
      ))}
    </ContextMenuRadioGroup>
  );

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger aria-label={t("sort.label")} data-file-sort-trigger render={<IconButton />}>
        <ArrowUpDown />
      </Menu.Trigger>
      <ContextMenuContent
        data-file-sort-menu
        side="bottom"
        align="start"
        alignOffset={0}
        sideOffset={4}
        className="w-36"
      >
        {section(t("sort.field"), sortFields, sort.field, (field) => onChange({ ...sort, field }))}
        <ContextMenuSeparator />
        {section(t("sort.direction"), sortDirections, sort.direction, (direction) => onChange({ ...sort, direction }))}
        <ContextMenuSeparator />
        {section(t("sort.layout"), fileListLayouts, layout, onLayoutChange)}
      </ContextMenuContent>
    </Menu.Root>
  );
}
