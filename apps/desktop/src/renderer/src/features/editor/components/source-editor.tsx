import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Eye } from "lucide-react";
import { codeFolding, foldGutter } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorView, keymap } from "@codemirror/view";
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

type Props = { file: Note; content: string; tools: HTMLElement | null; onChange?: (value: string) => void };

export function SourceEditor({ file, content, tools, onChange }: Props) {
  const { t } = useTranslation("editor");
  const ext = extension(file.id);
  const table = ext === "csv" || ext === "tsv";
  const [preview, setPreview] = useState(table);
  const hasPreview = table || ext === "html" || ext === "htm" || ext === "mdx";
  const rendered = preview && hasPreview;
  const [view, setView] = useState<EditorView | null>(null);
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
  if (pending && preview) setPreview(false);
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
      preview ? EditorView.contentAttributes.of({ tabindex: "0" }) : sourceFolding,
      ...(preview || plainText ? [EditorView.lineWrapping] : [])
    ],
    [syntax, open, preview, plainText]
  );

  return (
    <div
      data-active-note
      data-source-file
      data-source-preview={rendered || undefined}
      tabIndex={-1}
      className="relative h-full min-w-0 outline-none"
    >
      {tools &&
        createPortal(
          <Toggle
            size="icon-sm"
            aria-label={t(hasPreview ? "toolbar.preview" : "toolbar.readOnly")}
            data-source-mode={preview ? "edit" : "preview"}
            pressed={preview}
            onPressedChange={setPreview}
          >
            <Eye />
          </Toggle>,
          tools
        )}
      {rendered && (
        <PreviewBoundary file={file}>
          <Suspense fallback={<FileLoading />}>
            <SourcePreview source={content} ext={ext} />
          </Suspense>
        </PreviewBoundary>
      )}
      <div className={rendered ? "hidden" : "h-full"}>
        <SearchPanel search={search} readOnly={preview} />
        <CodeMirror
          className="h-full"
          height="100%"
          theme={editorTheme}
          value={value}
          readOnly={preview || loading || blocked}
          editable={!preview}
          extensions={extensions}
          onCreateEditor={setView}
          basicSetup={{
            searchKeymap: false,
            lineNumbers: !preview,
            foldGutter: false,
            highlightActiveLineGutter: !preview,
            highlightActiveLine: !preview
          }}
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
