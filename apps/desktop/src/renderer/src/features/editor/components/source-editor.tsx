import { EditorMenu } from "./editor-menu";
import { useEditorPosition, usePosition } from "./file-preview/reading-position";
import { useLayoutEffect, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Boxes, ChevronRight, SquareFunction, Variable } from "lucide-react";
import { codeFolding, foldGutter, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorView, keymap, type ViewUpdate } from "@codemirror/view";
import { type Extension } from "@codemirror/state";
import CodeMirror from "@uiw/react-codemirror";
import { extension } from "@shared/workspace-files";
import { PreviewMode } from "./file-preview/preview-mode";
import type { Note } from "@/types";
import { useNoteStore, useThemeStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked, useOperationStore } from "@/stores/note-store/operation-guard";
import { useWorkspaceMatch, useHasPendingMatch } from "../hooks/use-workspace-match";
import { editorSearchExtension, useEditorSearch } from "../hooks/use-editor-search";
import { createCustomTheme } from "../hooks/codemirror-extensions/theme";
import { sourceSymbol, type SourceSymbol } from "../hooks/source-symbol";
import { SearchPanel } from "./search-panel";
import { FileLoading, PreviewBoundary } from "./file-preview/file-unavailable";
import SourcePreview from "./file-preview/source-preview";
import { PreviewReady, usePreviewReady } from "./file-preview/preview-transition";

const symbolIcons = {
  function: { icon: Box, className: "text-(--palette-4)" },
  method: { icon: SquareFunction, className: "text-(--palette-2)" },
  class: { icon: Boxes, className: "text-(--palette-3)" },
  variable: { icon: Variable, className: "text-(--palette-1)" }
};

function SymbolIcon({ kind }: { kind: SourceSymbol["kind"] }) {
  const { icon: Icon, className } = symbolIcons[kind];
  return <Icon aria-hidden className={`size-4 shrink-0 ${className}`} strokeWidth={1.6} />;
}

// 使用与其他编辑器控件一致的折叠箭头，避免浏览器自带的悬停提示。
const sourceFolding = [
  foldGutter({
    markerDOM(open) {
      const marker = document.createElement("span");
      if (open) marker.className = "cm-foldOpen";
      return marker;
    }
  }),
  codeFolding({
    placeholderDOM(view, unfold) {
      const marker = document.createElement("span");
      marker.className = "cm-foldPlaceholder";
      marker.textContent = "…";
      marker.setAttribute("aria-label", view.state.phrase("folded code"));
      marker.onclick = unfold;
      return marker;
    }
  })
];

function useLanguage(file: string) {
  const [syntax, setSyntax] = useState<Extension>([]);
  useEffect(() => {
    const ext = extension(file);
    const language = languages.find((item) => item.extensions.includes(ext === "mdx" ? "md" : ext));
    let active = true;
    void language
      ?.load()
      .then((support) => {
        if (active) setSyntax(support);
      })
      .catch(() => {
        /* Remain a plain-text editor. */
      });
    return () => {
      active = false;
    };
  }, [file]);
  return syntax;
}

type Props = {
  file: Note;
  content: string;
  tools: HTMLElement | null;
  symbolSlot?: HTMLElement | null;
  onChange?: (value: string) => void;
};

export function SourceEditor({ file, content, tools, symbolSlot, onChange }: Props) {
  const ext = extension(file.id);
  const table = ext === "csv" || ext === "tsv";
  // 只有能渲染表格或排版内容的文件才提供预览。
  const canPreview = table || ext === "html" || ext === "htm" || ext === "mdx";
  const place = usePosition();
  const [mode, setMode] = useState<"edit" | "opening" | "preview">(() =>
    canPreview && (place?.get("preview") ?? table) ? "opening" : "edit"
  );
  const preview = canPreview && mode !== "edit";
  const opening = mode === "opening";
  const reveal = useCallback(() => setMode("preview"), []);
  const [view, setView] = useState<EditorView | null>(null);
  const switchingFile = usePreviewReady(preview ? !opening : !!view);
  const [symbol, setSymbol] = useState<SourceSymbol | null>(null);
  const updateSymbol = useCallback((update: ViewUpdate) => {
    if (update.selectionSet || update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
      const next = sourceSymbol(update.state);
      setSymbol((previous) =>
        previous?.name === next?.name && previous?.kind === next?.kind && previous?.from === next?.from
          ? previous
          : next
      );
    }
  }, []);
  const syntax = useLanguage(file.id);
  const [newline] = useState(() => content.match(/\r\n?|\n/)?.[0] ?? "\n");
  const value = useMemo(() => content.replace(/\r\n?/g, "\n"), [content]);
  const theme = useThemeStore((state) => state.theme);
  const plainText = ext === "txt" || ext === "log";
  const editorTheme = useMemo(
    () => createCustomTheme(theme === "dark", plainText ? "text" : "code"),
    [theme, plainText]
  );
  const loading = useWorkspaceStore((state) => state.isLoading);
  const blocked = useOperationStore((state) => state.fileOperationCount > 0 || state.closeRequestCount > 0);
  const search = useEditorSearch(view);
  const pending = useHasPendingMatch(file.id);
  if (pending && preview) setMode("edit");
  useLayoutEffect(() => {
    if (canPreview && !opening) place?.set("preview", preview);
  }, [place, canPreview, opening, preview]);
  useEditorPosition(view, file.id, !preview);
  useWorkspaceMatch(view, file.id, !preview);
  const open = search.open;
  const extensions = useMemo(
    () => [
      syntax,
      editorSearchExtension,
      keymap.of([
        {
          key: "Mod-f",
          run: () => {
            open();
            return true;
          }
        }
      ]),
      sourceFolding,
      ...(plainText ? [EditorView.lineWrapping] : [])
    ],
    [syntax, open, plainText]
  );

  return (
    <div
      data-active-note
      data-source-file
      data-source-preview={preview || undefined}
      tabIndex={-1}
      className="relative h-full min-w-0 outline-none"
    >
      {!preview &&
        view &&
        symbolSlot &&
        symbol &&
        createPortal(
          <>
            <ChevronRight aria-hidden className="size-4 shrink-0" strokeWidth={1.6} />
            <button
              data-source-symbol={symbol.kind}
              type="button"
              className="hover:text-foreground flex h-7 min-w-0 items-center gap-1 rounded-sm px-1"
              onClick={() => {
                view.dispatch({ selection: { anchor: symbol.from }, scrollIntoView: true });
                view.focus();
              }}
            >
              <SymbolIcon kind={symbol.kind} />
              <bdi className="truncate">{symbol.name}</bdi>
            </button>
          </>,
          symbolSlot
        )}
      {canPreview &&
        tools &&
        createPortal(
          <PreviewMode
            preview={preview}
            notice={preview && !table ? "static" : undefined}
            onToggle={(pressed) => setMode(pressed ? "opening" : "edit")}
          />,
          tools
        )}
      {preview && (
        <div className={opening ? "invisible absolute inset-0" : "h-full"}>
          <PreviewReady value={opening ? reveal : undefined}>
            <PreviewBoundary file={file}>
              <SourcePreview source={content} ext={ext} tools={tools} />
            </PreviewBoundary>
          </PreviewReady>
        </div>
      )}
      {opening && !switchingFile && <FileLoading />}
      <div className={mode === "preview" ? "hidden" : "h-full"} inert={opening}>
        <SearchPanel search={search} />
        <EditorMenu view={view} file={file.id}>
          <CodeMirror
            className="h-full"
            height="100%"
            theme={editorTheme}
            value={value}
            readOnly={preview || loading || blocked}
            editable={!preview}
            extensions={extensions}
            onCreateEditor={(editor) => {
              setView(editor);
              setSymbol(sourceSymbol(editor.state));
            }}
            onUpdate={updateSymbol}
            basicSetup={{ searchKeymap: false, foldGutter: false }}
            onChange={(next) => {
              if (
                preview ||
                isEditingBlocked() ||
                useWorkspaceStore.getState().isLoading ||
                useNoteStore.getState().selectedNoteId !== file.id
              )
                return;
              onChange?.(newline === "\n" ? next : next.replaceAll("\n", newline));
            }}
          />
        </EditorMenu>
      </div>
    </div>
  );
}
