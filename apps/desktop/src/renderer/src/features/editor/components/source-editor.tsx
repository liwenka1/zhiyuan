import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Box, ChevronRight, Eye } from "lucide-react";
import { codeFolding, foldGutter, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorView, keymap, type ViewUpdate } from "@codemirror/view";
import { type Extension } from "@codemirror/state";
import CodeMirror from "@uiw/react-codemirror";
import { extension } from "@shared/workspace-files";
import { Toggle } from "@/components/ui/toggle";
import type { Note } from "@/types";
import { useNoteStore, useThemeStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked, useOperationStore } from "@/stores/note-store/operation-guard";
import { useWorkspaceMatch, useHasPendingMatch } from "../hooks/use-workspace-match";
import { editorSearchExtension, useEditorSearch } from "../hooks/use-editor-search";
import { createCustomTheme } from "../hooks/codemirror-extensions/theme";
import { sourceSymbol } from "../hooks/source-symbol";
import { SearchPanel } from "./search-panel";
import { FileLoading, PreviewBoundary } from "./file-preview/file-unavailable";
const SourcePreview = lazy(() => import("./file-preview/source-preview"));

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
  const { t } = useTranslation("editor");
  const ext = extension(file.id);
  const table = ext === "csv" || ext === "tsv";
  // 只有能渲染表格或排版内容的文件才提供预览。
  const canPreview = table || ext === "html" || ext === "htm" || ext === "mdx";
  const [showPreview, setShowPreview] = useState(table);
  const preview = canPreview && showPreview;
  const [view, setView] = useState<EditorView | null>(null);
  const [symbol, setSymbol] = useState<string>();
  const updateSymbol = useCallback((update: ViewUpdate) => {
    if (update.selectionSet || update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
      setSymbol(sourceSymbol(update.state)?.name);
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
  if (pending && preview) setShowPreview(false);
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
              data-source-symbol
              type="button"
              className="hover:text-foreground flex h-7 min-w-0 items-center gap-1 rounded-sm px-1"
              onClick={() => {
                const current = sourceSymbol(view.state);
                if (!current) return;
                view.dispatch({ selection: { anchor: current.from }, scrollIntoView: true });
                view.focus();
              }}
            >
              <Box aria-hidden className="size-4 shrink-0 text-(--palette-4)" strokeWidth={1.6} />
              <bdi className="truncate">{symbol}</bdi>
            </button>
          </>,
          symbolSlot
        )}
      {canPreview &&
        tools &&
        createPortal(
          <Toggle
            size="icon-sm"
            aria-label={t("toolbar.preview")}
            data-source-mode={preview ? "edit" : "preview"}
            pressed={preview}
            onPressedChange={setShowPreview}
          >
            <Eye />
          </Toggle>,
          tools
        )}
      {preview && (
        <PreviewBoundary file={file}>
          <Suspense fallback={<FileLoading />}>
            <SourcePreview source={content} ext={ext} />
          </Suspense>
        </PreviewBoundary>
      )}
      <div className={preview ? "hidden" : "h-full"}>
        <SearchPanel search={search} />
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
            setSymbol(sourceSymbol(editor.state)?.name);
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
      </div>
    </div>
  );
}
