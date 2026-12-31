import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  openKeyboardMenu
} from "@/components/ui/context-menu";
import { FileLocationItems } from "./file-menu-items";
import { copyItem } from "./workspace-file-items";
import { shellIpc } from "@/ipc";
import { toast } from "sonner";
import { buildBindingParts } from "./settings/tabs/shortcuts/shortcuts-utils";
import { WorkspaceFileIcon } from "./workspace-file-icon";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { isAttachment } from "@shared/workspace-files";
import { inFolder, joinWorkspacePath } from "@/lib/workspace-paths";
import { cn } from "@/lib/utils";
import { CONTENT_LIMIT, type ContentMatch } from "./content-search";
import { useContentSearch } from "./use-content-search";
import { Folder, FileText, Search, FolderSearch, History } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFolderStore, useNoteStore, useShortcutsStore, useWorkspaceStore } from "@/stores";
import { findWorkspaceSearchResults, type WorkspaceSearchResult } from "./workspace-search-matches";

type SearchItem = WorkspaceSearchResult | ContentMatch;
type SearchGroup = { id: "files" | "folders" | "content"; items: SearchItem[] };
const filters = ["all", "names", "content", "folders", "attachments"] as const;
type Filter = (typeof filters)[number];
const HIGHLIGHT = "rounded-[3px] bg-search-match text-search-match-foreground";

function Highlight({ text, query }: { text: string; query: string }) {
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (start === -1 || !query) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark className={HIGHLIGHT}>{text.slice(start, start + query.length)}</mark>
      {text.slice(start + query.length)}
    </>
  );
}

interface WorkspaceSearchProps {
  onSelectMatch?: (result: ContentMatch) => void;
  onSelectFolder: (folderId: string) => void;
  onSelectNote: (noteId: string) => void;
  focusRequest?: number;
  disabled?: boolean;
}

const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

export function WorkspaceSearch({ disabled = false, ...props }: WorkspaceSearchProps) {
  const revision = useWorkspaceStore((state) => state.revision);
  const unavailable = useWorkspaceStore((state) => !state.workspacePath || state.isLoading);
  const searchDisabled = disabled || unavailable;

  return (
    <WorkspaceSearchInput
      key={`${revision}:${searchDisabled}`}
      {...props}
      disabled={searchDisabled}
      revision={revision}
    />
  );
}

function WorkspaceSearchInput({
  onSelectMatch,
  onSelectFolder,
  onSelectNote,
  focusRequest = 0,
  disabled = false,
  revision
}: WorkspaceSearchProps & { revision: number }) {
  const { t } = useTranslation("common");
  const shortcut = useShortcutsStore((state) => state.shortcuts.toggleNoteSearch);
  const shortcutLabel = buildBindingParts(shortcut, /mac/i.test(navigator.userAgent), "toggleNoteSearch").join(" + ");
  const folders = useFolderStore((state) => state.folders);
  const notes = useNoteStore((state) => state.notes);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const [menuTarget, setMenuTarget] = useState<SearchItem>();
  const menuOpen = useRef(false);
  const absolute = workspacePath && menuTarget && joinWorkspacePath(workspacePath, menuTarget.id);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const lastFocusRequest = useRef(focusRequest);
  const [isComposing, setIsComposing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [local, setLocal] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const selected = useFolderStore((state) => state.selectedFolderId);
  const scope = local ? selected : null;
  const term = isComposing ? "" : query.trim();
  const history = !query && showRecent && recent.length > 0;
  const open = !disabled && (!!term || history);
  const scopedNotes = useMemo(() => (scope ? notes.filter((note) => inFolder(note.id, scope)) : notes), [notes, scope]);
  const bodyQuery = filter === "all" || filter === "content" ? term : "";
  const result = useContentSearch(scopedNotes, bodyQuery);
  const content = result?.matches ?? null;
  const searching = !!bodyQuery && !result?.complete;
  const nameGroups = useMemo<SearchGroup[]>(() => {
    if (!term) return [];
    const result: SearchGroup[] = [];
    if (filter !== "content") {
      const targets =
        filter === "folders"
          ? []
          : filter === "all"
            ? scopedNotes
            : scopedNotes.filter((note) => isAttachment(note.id) === (filter === "attachments"));
      const directories =
        filter === "folders" || filter === "all"
          ? scope
            ? folders.filter((folder) => inFolder(folder.id, scope))
            : folders
          : [];
      const matches = findWorkspaceSearchResults(directories, targets, query);
      if (matches.folders.length) result.push({ id: "folders", items: matches.folders });
      if (matches.files.length) result.push({ id: "files", items: matches.files });
      if (matches.filesFirst) result.reverse();
    }
    return result;
  }, [folders, scopedNotes, filter, scope, term, query]);
  const groups = useMemo<SearchGroup[]>(
    () =>
      bodyQuery && content?.length
        ? [...nameGroups, { id: "content", items: content.slice(0, CONTENT_LIMIT) }]
        : nameGroups,
    [nameGroups, bodyQuery, content]
  );

  const close = () => {
    setQuery("");
    setShowRecent(false);
    setFilter("all");
    setLocal(false);
  };

  useEffect(() => {
    if (lastFocusRequest.current === focusRequest) return;
    lastFocusRequest.current = focusRequest;
    if (disabled) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [disabled, focusRequest]);

  const selectResult = (result: SearchItem | null) => {
    const workspace = useWorkspaceStore.getState();
    if (!result || disabled || workspace.isLoading || workspace.revision !== revision) return;

    setRecent((items) => [term, ...items.filter((item) => item !== term)].slice(0, 5));
    close();
    if (result.kind === "content" && onSelectMatch) {
      onSelectMatch(result);
    } else if (result.kind === "folder") {
      onSelectFolder(result.id);
    } else {
      onSelectNote(result.id);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      // Let the input method handle these keys before the result list sees them.
      event.stopPropagation();
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      const focused = event.currentTarget.getAttribute("aria-activedescendant");
      const target =
        (focused && document.getElementById(focused)) ||
        document.querySelector<HTMLElement>("[data-result-id][data-highlighted]");
      if (target?.hasAttribute("data-result-id")) {
        event.preventDefault();
        event.stopPropagation();
        openKeyboardMenu(target);
      }
      return;
    }
    if (event.key === "Enter" && searching && !groups.length) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== "Escape") return;

    event.preventDefault();
    event.stopPropagation();
    close();
    const previousFocus = previousFocusRef.current;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
  };

  return (
    <Autocomplete.Root
      items={groups}
      filter={null}
      open={open}
      openOnInputClick={false}
      disabled={disabled}
      value={disabled ? "" : query}
      itemToStringValue={(item: SearchItem) => item.name}
      autoHighlight="always"
      keepHighlight
      onValueChange={(value, details) => {
        if (details.reason === "input-change" || details.reason === "input-clear") setQuery(value);
      }}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !menuOpen.current) close();
      }}
    >
      <label
        className="group border-border bg-muted/50 focus-within:border-ring @container/search flex h-7 w-full min-w-0 cursor-text items-center gap-2 rounded-md border pr-2 pl-2.5 transition-colors"
        style={NO_DRAG}
      >
        <Search aria-hidden="true" className="text-muted-foreground pointer-events-none size-3.5 shrink-0" />
        <Autocomplete.Input
          ref={inputRef}
          aria-label={t("workspaceSearch.placeholder")}
          placeholder={t("workspaceSearch.hint")}
          className="text-foreground placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-sm text-ellipsis outline-none disabled:opacity-50"
          onFocus={(event) => {
            setShowRecent(true);
            if (
              menuOpen.current ||
              (event.relatedTarget instanceof Element && event.relatedTarget.closest("[role=menu]"))
            )
              return;
            previousFocusRef.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
          }}
          onCompositionStart={() => {
            setIsComposing(true);
          }}
          onCompositionEnd={() => {
            setIsComposing(false);
          }}
          onKeyDownCapture={handleKeyDown}
        />
        {!query && (
          <kbd className="text-muted-foreground bg-muted pointer-events-none hidden max-w-[40%] shrink-0 truncate rounded px-1.5 py-0.5 font-sans text-[10px] leading-snug select-none group-focus-within:hidden @min-[20rem]/search:block">
            {shortcutLabel}
          </kbd>
        )}
      </label>

      <Autocomplete.Portal>
        <Autocomplete.Positioner
          align="center"
          sideOffset={10}
          className="z-40 w-[min(35rem,calc(100vw-2rem))]"
          style={NO_DRAG}
        >
          <Autocomplete.Popup
            initialFocus={false}
            finalFocus={false}
            className="border-border bg-popover text-popover-foreground flex max-h-[min(32rem,var(--available-height))] flex-col overflow-hidden rounded-xl border shadow-xl"
            onMouseDown={(event) => {
              if ((event.target as Element).closest("button")) event.preventDefault();
            }}
          >
            {history ? (
              <div className="p-2">
                <div className="text-muted-foreground flex items-center justify-between px-2 py-1 text-xs">
                  {t("workspaceSearch.recent")}
                  <button type="button" className="hover:text-foreground" onClick={() => setRecent([])}>
                    {t("workspaceSearch.clear")}
                  </button>
                </div>
                {recent.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className="hover:bg-row-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm"
                    onClick={() => {
                      setQuery(item);
                      inputRef.current?.focus();
                    }}
                  >
                    <History className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="truncate">{item}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="border-divider flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
                {filters.map((key) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={key === filter}
                    onClick={() => {
                      setFilter(key);
                      inputRef.current?.focus();
                    }}
                    className="text-muted-foreground hover:bg-muted aria-pressed:bg-selection aria-pressed:text-primary rounded-md px-2.5 py-1 text-xs font-medium"
                  >
                    {t(`workspaceSearch.${key}`)}
                  </button>
                ))}
                {selected && (
                  <button
                    type="button"
                    aria-pressed={local}
                    aria-description={t("workspaceSearch.scopeHelp", { folder: selected })}
                    onClick={() => {
                      setLocal(!local);
                      inputRef.current?.focus();
                    }}
                    className="text-muted-foreground hover:bg-muted aria-pressed:text-primary aria-pressed:bg-selection ml-auto flex max-w-40 items-center gap-1 rounded-md px-2 py-1 text-xs"
                  >
                    <FolderSearch className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {local ? selected.slice(selected.lastIndexOf("/") + 1) : t("workspaceSearch.scope")}
                    </span>
                  </button>
                )}
              </div>
            )}
            {!history && (
              <Autocomplete.Empty className="text-muted-foreground px-3 py-6 text-center text-sm empty:hidden">
                {searching
                  ? t("workspaceSearch.loading")
                  : result?.unreadable
                    ? t("workspaceSearch.unreadable", { count: result.unreadable })
                    : filter === "content"
                      ? t("workspaceSearch.empty")
                      : t("workspaceSearch.noResults")}
              </Autocomplete.Empty>
            )}
            <ContextMenu
              onOpenChange={(open) => {
                menuOpen.current = open;
              }}
            >
              <ContextMenuTrigger
                asChild
                onContextMenuCapture={(event) => {
                  if (!(event.target instanceof Element && event.target.closest("[data-result-id]")))
                    event.stopPropagation();
                }}
              >
                <Autocomplete.List
                  key={groups[0]?.id}
                  className={cn("min-h-0 overflow-y-auto overscroll-contain", groups.length > 0 && "p-1.5")}
                >
                  {(group: SearchGroup) => (
                    <Autocomplete.Group key={group.id} items={group.items}>
                      <Autocomplete.GroupLabel className="text-muted-foreground px-2.5 pt-2 pb-1 text-xs font-medium">
                        {t(`workspaceSearch.${group.id}`)}{" "}
                        <span className="ml-1 tabular-nums">
                          {group.items.length}
                          {group.id === "content" && content && content.length > CONTENT_LIMIT && "+"}
                        </span>
                      </Autocomplete.GroupLabel>
                      <Autocomplete.Collection>
                        {(result: SearchItem) => (
                          <Autocomplete.Item
                            key={result.kind === "content" ? `${result.id}:${result.line}` : result.id}
                            value={result}
                            data-result-id={result.id}
                            onContextMenuCapture={() => setMenuTarget(result)}
                            onClick={() => selectResult(result)}
                            className="data-highlighted:bg-accent data-highlighted:text-accent-foreground flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none"
                          >
                            {result.kind === "folder" ? (
                              <Folder aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                            ) : (
                              <WorkspaceFileIcon id={result.id} className="mt-0.5" />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline gap-2">
                                <span className="max-w-full truncate font-medium">
                                  <Highlight text={result.name} query={term} />
                                </span>
                                {result.kind === "content" && result.id.includes("/") && (
                                  <span dir="rtl" className="text-muted-foreground truncate text-left text-xs">
                                    <bdi>{result.id.split("/").slice(0, -1).join(" / ")}</bdi>
                                  </span>
                                )}
                                {result.kind === "content" && (
                                  <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
                                    {t("workspaceSearch.line", { line: result.line })}
                                  </span>
                                )}
                              </span>
                              {result.kind !== "content" && result.id !== result.name && (
                                <span dir="rtl" className="text-muted-foreground block truncate text-left text-xs">
                                  <bdi>
                                    <Highlight text={result.id} query={term} />
                                  </bdi>
                                </span>
                              )}
                              {result.kind === "content" && (
                                <span className="mt-1 block truncate text-[13px]">
                                  {result.before}
                                  <mark className={HIGHLIGHT}>{result.match}</mark>
                                  {result.after}
                                </span>
                              )}
                            </span>
                          </Autocomplete.Item>
                        )}
                      </Autocomplete.Collection>
                    </Autocomplete.Group>
                  )}
                </Autocomplete.List>
              </ContextMenuTrigger>
              <ContextMenuContent finalFocus={menuTarget && open ? inputRef : false}>
                {menuTarget && (
                  <>
                    <div data-menu-target className="text-muted-foreground max-w-64 px-2 py-1.5 text-xs wrap-anywhere">
                      {menuTarget.id}
                    </div>
                    <ContextMenuItem data-search-open onClick={() => selectResult(menuTarget)}>
                      {menuTarget.kind === "folder" ? <Folder /> : <FileText />}
                      {t("editor:itemMenu.open")}
                    </ContextMenuItem>
                    <FileLocationItems
                      file={menuTarget.id}
                      onShowNoteInExplorer={
                        absolute
                          ? () =>
                              void shellIpc
                                .showItemInFolder(absolute)
                                .catch(() => toast.error(t("note:errors.showInExplorerFailed")))
                          : undefined
                      }
                      onCopyNoteRelativePath={(id) => void copyItem(id, true)}
                      onCopyNoteAbsolutePath={absolute ? () => void copyItem(absolute, true) : undefined}
                    />
                  </>
                )}
              </ContextMenuContent>
            </ContextMenu>
            {!history && (
              <div className="border-divider text-muted-foreground flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs">
                <span className="mr-auto truncate">
                  {searching && groups.length > 0
                    ? t("workspaceSearch.loading")
                    : result?.unreadable && groups.length
                      ? t("workspaceSearch.unreadable", { count: result.unreadable })
                      : content && content.length > CONTENT_LIMIT
                        ? t("workspaceSearch.more", { count: CONTENT_LIMIT })
                        : null}
                </span>
                <span className="shrink-0">↑ ↓ {t("workspaceSearch.navigate")}</span>
                <span className="shrink-0">↵ {t("workspaceSearch.open")}</span>
                <span className="shrink-0">Esc {t("workspaceSearch.close")}</span>
              </div>
            )}
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
