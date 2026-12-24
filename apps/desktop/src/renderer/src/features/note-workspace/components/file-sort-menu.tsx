import { Menu } from "@base-ui/react/menu";
import { ArrowUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/button";
import {
  ContextMenuContent,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator
} from "@/components/ui/context-menu";
import { sortDirections, sortFields, type FileSort } from "../lib/file-sort";

interface FileSortMenuProps {
  sort: FileSort;
  onChange: (sort: FileSort) => void;
}

export function FileSortMenu({ sort, onChange }: FileSortMenuProps) {
  const { t } = useTranslation("note");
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
        <ContextMenuRadioGroup
          aria-label={t("sort.field")}
          value={sort.field}
          onValueChange={(field: FileSort["field"]) => onChange({ ...sort, field })}
        >
          {sortFields.map((field) => (
            <ContextMenuRadioItem key={field} value={field}>
              {t(`sort.${field}`)}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
        <ContextMenuSeparator />
        <ContextMenuRadioGroup
          aria-label={t("sort.direction")}
          value={sort.direction}
          onValueChange={(direction: FileSort["direction"]) => onChange({ ...sort, direction })}
        >
          {sortDirections.map((direction) => (
            <ContextMenuRadioItem key={direction} value={direction}>
              {t(`sort.${direction}`)}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
      </ContextMenuContent>
    </Menu.Root>
  );
}
