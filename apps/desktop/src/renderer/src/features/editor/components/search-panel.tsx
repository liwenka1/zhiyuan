import { useEffect, useRef } from "react";
import { ChevronUp, ChevronDown, X, Replace } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import type { UseEditorSearchReturn } from "../hooks/use-editor-search";

interface SearchPanelProps {
  search: UseEditorSearchReturn;
  readOnly?: boolean;
}

export function SearchPanel({ search, readOnly = false }: SearchPanelProps) {
  const { t } = useTranslation("editor");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const { state, close, setSearchText, setReplaceText, toggleReplace, findNext, findPrevious, replace, replaceAll } =
    search;

  // 仅在首次打开时聚焦并全选
  useEffect(() => {
    if (state.isOpen && !wasOpenRef.current && searchInputRef.current) {
      searchInputRef.current.focus();
      searchInputRef.current.select();
    }
    wasOpenRef.current = state.isOpen;
  }, [state.isOpen]);

  // 处理键盘事件
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        findPrevious();
      } else {
        findNext();
      }
    }
  };

  if (!state.isOpen) {
    return null;
  }

  return (
    <div
      className="bg-background absolute top-2 right-4 z-50 rounded-lg border p-2 shadow-md"
      onKeyDown={handleKeyDown}
    >
      {/* 搜索行 */}
      <div className="flex items-center gap-1.5">
        <Input
          ref={searchInputRef}
          className="h-8 w-48"
          placeholder={t("search.placeholder")}
          value={state.searchText}
          onChange={(e) => setSearchText(e.target.value)}
          onFocus={(e) => {
            // 聚焦时将光标移到文本末尾
            const len = e.target.value.length;
            e.target.setSelectionRange(len, len);
          }}
        />
        <span className="text-muted-foreground min-w-14 text-center text-xs">
          {state.searchText ? `${state.currentMatch}/${state.matchCount}` : ""}
        </span>
        <IconButton
          onClick={findPrevious}
          disabled={!state.searchText || state.matchCount === 0}
          aria-label={t("search.previous")}
        >
          <ChevronUp className="size-4" />
        </IconButton>
        <IconButton
          onClick={findNext}
          disabled={!state.searchText || state.matchCount === 0}
          aria-label={t("search.next")}
        >
          <ChevronDown className="size-4" />
        </IconButton>
        {!readOnly && (
          <IconButton
            className={state.showReplace ? "bg-muted text-foreground" : ""}
            onClick={toggleReplace}
            aria-label={t("search.toggleReplace")}
            aria-expanded={state.showReplace}
          >
            <Replace className="size-4" />
          </IconButton>
        )}
        <IconButton onClick={close} aria-label={t("search.close")}>
          <X className="size-4" />
        </IconButton>
      </div>

      {/* 替换行 */}
      {!readOnly && state.showReplace && (
        <div className="mt-2 flex items-center gap-1.5">
          <Input
            className="h-8 w-48"
            placeholder={t("search.replacePlaceholder")}
            value={state.replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) {
                  replaceAll();
                } else {
                  replace();
                }
              }
            }}
          />
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={replace}
            disabled={!state.searchText || state.matchCount === 0}
          >
            {t("search.replace")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={replaceAll}
            disabled={!state.searchText || state.matchCount === 0}
          >
            {t("search.replaceAll")}
          </Button>
        </div>
      )}
    </div>
  );
}
