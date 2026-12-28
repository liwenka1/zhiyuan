import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ScopeListProps {
  ids: string[];
  changes: Set<string>;
  references?: boolean;
  project?: boolean;
  documents?: boolean;
  onChange: (next: Set<string>) => void;
}
export function ScopeList({
  ids,
  changes,
  references = false,
  project = false,
  documents = false,
  onChange
}: ScopeListProps) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(50);
  const query = filter.trim().toLowerCase();
  const visible = ids.filter((file) => file.toLowerCase().includes(query));
  const checkedFile = (file: string) => (references ? changes.has(file) : !changes.has(file));
  const count = ids.filter(checkedFile).length;
  function toggle(paths: string[], checked: boolean) {
    const next = new Set(changes);
    for (const file of paths) {
      if (checked !== references) next.delete(file);
      else next.add(file);
    }
    onChange(next);
  }
  return (
    <details className="group text-xs">
      <summary
        data-check-scope
        className="text-foreground hover:text-primary flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm font-medium"
      >
        <ChevronRight aria-hidden className="size-3.5 shrink-0 group-open:rotate-90" />
        {t(documents ? "pickDocuments" : references ? "addSources" : project ? "projectScope" : "checkScope", {
          count,
          total: ids.length
        })}
      </summary>
      <div className="border-border mt-2 rounded-md border p-2">
        <div className="flex items-center gap-1">
          <Input
            value={filter}
            className="h-7 text-xs"
            placeholder={t("filter")}
            aria-label={t("filter")}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(50);
            }}
          />
          <Button variant="ghost" size="xs" disabled={!visible.length} onClick={() => toggle(visible, true)}>
            {t("include")}
          </Button>
          <Button variant="ghost" size="xs" disabled={!visible.length} onClick={() => toggle(visible, false)}>
            {t("exclude")}
          </Button>
        </div>
        <div key={query} className="mt-2 max-h-36 overflow-auto">
          {visible.slice(0, limit).map((file) => (
            <label key={file} className="hover:bg-muted flex cursor-pointer items-start gap-2 rounded px-1.5 py-1.5">
              <input
                type="checkbox"
                data-shared-note={documents ? undefined : file}
                data-shared-document={documents ? file : undefined}
                className="accent-primary"
                checked={checkedFile(file)}
                onChange={(e) => toggle([file], e.target.checked)}
              />
              <span className="wrap-anywhere">{file}</span>
            </label>
          ))}
          {visible.length === 0 && <p className="text-muted-foreground px-2 py-1">{t("noMatches")}</p>}
          {visible.length > limit && (
            <Button variant="ghost" size="xs" onClick={() => setLimit(limit + 50)}>
              {t("showMore")}
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}
