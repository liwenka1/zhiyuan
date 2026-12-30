import { ItemMenu } from "@/components/app/item-menu";
import { useCallback, useMemo, type ReactNode, type RefObject } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import type { GitFile } from "@shared/git";
import { cn } from "@/lib/utils";
import { ChangeFile, revealChange, rowClass } from "../versions/columns";

type Area = GitFile["area"] | "conflicts";
type Section = { area: Area; top: number; files: GitFile[] };
type ListProps = {
  files: GitFile[];
  selected?: GitFile;
  viewport: RefObject<HTMLDivElement | null>;
  loading: boolean;
  select: (row: GitFile) => void;
  menu: (row: GitFile) => ReactNode;
};

const headerHeight = 28;
const groupGap = 12;
const height = (row: GitFile) => (row.file.includes("/") ? 52 : 36);
export const changeKey = (row: GitFile) => row.area + ":" + row.file;

function Group({ files, selected, viewport, loading, select, menu, area, top }: ListProps & Section) {
  const { t } = useTranslation("editor", { keyPrefix: "git" });
  const heading = area !== "commit";
  const margin = top + (heading ? headerHeight : 0);
  const current = selected ? files.indexOf(selected) : -1;
  const virtual = files.length > 128;
  const getItemKey = useCallback((i: number) => changeKey(files[i]), [files]);
  // Keep Home/End and both neighbors of the selected file reachable even after scrolling away.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indices = new Set(defaultRangeExtractor(range));
      indices.add(0);
      indices.add(range.count - 1);
      if (current >= 0) {
        for (let i = Math.max(0, current - 1); i <= Math.min(range.count - 1, current + 1); i++) indices.add(i);
      }
      return [...indices].sort((a, b) => a - b);
    },
    [current]
  );
  // eslint-disable-next-line react-hooks/incompatible-library
  const list = useVirtualizer({
    enabled: virtual,
    count: files.length,
    getItemKey,
    getScrollElement: () => viewport.current,
    estimateSize: (i) => height(files[i]),
    scrollMargin: margin,
    rangeExtractor,
    overscan: 8
  });
  const render = (row: GitFile, start?: number) => (
    <ItemMenu key={changeKey(row)} items={menu(row)}>
      <button
        type="button"
        data-version-row
        data-git-file={row.file}
        data-change={row.code}
        disabled={loading}
        ref={selected === row ? revealChange : undefined}
        aria-current={selected === row}
        className={cn(rowClass, heading && "scroll-mt-7", virtual && "absolute inset-x-0")}
        style={{ height: height(row), top: start }}
        onClick={() => select(row)}
      >
        <ChangeFile file={row.file} code={row.code} />
      </button>
    </ItemMenu>
  );
  return (
    <section data-git-group={area} style={{ marginBottom: groupGap }}>
      {heading && (
        <h3
          className="text-muted-foreground bg-background sticky top-0 z-10 flex items-center justify-between px-2 text-xs font-medium"
          style={{ height: headerHeight }}
        >
          <span>{area === "conflicts" ? t("pull.unresolved") : t(area)}</span>
          <span>{files.length}</span>
        </h3>
      )}
      {virtual ? (
        <div className="relative" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map(({ index, start }) => render(files[index], start - margin))}
        </div>
      ) : (
        files.map((row) => render(row))
      )}
    </section>
  );
}

function changeGroups(files: GitFile[]) {
  const groups: Record<Area, GitFile[]> = { conflicts: [], staged: [], working: [], commit: [] };
  for (const row of files) groups[row.code === "U" && row.area !== "commit" ? "conflicts" : row.area].push(row);
  let top = 0;
  const sections: Section[] = [];
  for (const area of Object.keys(groups) as Area[]) {
    const rows = groups[area];
    if (!rows.length) continue;
    sections.push({ area, files: rows, top });
    top += (area === "commit" ? 0 : headerHeight) + groupGap;
    for (const row of rows) top += height(row);
  }
  return sections;
}

export function ChangeList({ files, ...props }: ListProps) {
  const groups = useMemo(() => changeGroups(files), [files]);
  return groups.map((group) => <Group key={group.area} {...group} {...props} />);
}
