import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { languages } from "@codemirror/language-data";
import { EditorView, keymap } from "@codemirror/view";
import { type Extension } from "@codemirror/state";
import CodeMirror from "@uiw/react-codemirror";
import { extension } from "@shared/workspace-files";
import type { Note } from "@/types";
import { useNoteStore, useThemeStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked, useOperationStore } from "@/stores/note-store/operation-guard";
import { useWorkspaceMatch, useHasPendingMatch } from "../hooks/use-workspace-match";
import { useEditorSearch } from "../hooks/use-editor-search";
import { SearchPanel } from "./search-panel";

import { FileLoading, PreviewBoundary } from "./file-preview/file-unavailable";
const SourcePreview = lazy(() => import("./file-preview/source-preview"));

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
  const { t } = useTranslation("note");
  const ext = extension(file.id);
  const table = ext === "csv" || ext === "tsv";
  const [preview, setPreview] = useState(table);
  const rendered = preview && (table || ext === "html" || ext === "htm" || ext === "mdx");
  const [view, setView] = useState<EditorView | null>(null);
  const syntax = useLanguage(file.id);
  const [newline] = useState(() => content.match(/\r\n?|\n/)?.[0] ?? "\n");
  const value = useMemo(() => content.replace(/\r\n?/g, "\n"), [content]);
  const theme = useThemeStore((state) => state.theme);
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
      keymap.of([
        {
          key: "Mod-f",
          run: () => {
            open();
            return true;
          }
        }
      ]),
      EditorView.theme({
        "&.cm-editor": { backgroundColor: "transparent", fontSize: "14px" },
        "&.cm-focused": { outline: "none" },
        ".cm-gutters": { backgroundColor: "transparent", border: "none" },
        ".cm-content": { paddingBottom: "30vh" },
        ".cm-scroller": { lineHeight: "1.7" }
      }),
      ...(preview || extension(file.id) === "txt" ? [EditorView.lineWrapping] : [])
    ],
    [syntax, open, preview, file.id]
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
          <div className="bg-muted flex items-center gap-0.5 rounded-md p-0.5 text-xs">
            {[false, true].map((mode) => (
              <button
                key={String(mode)}
                type="button"
                aria-pressed={preview === mode}
                data-source-mode={mode ? "preview" : "edit"}
                onClick={() => setPreview(mode)}
                className="text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground rounded px-2.5 py-1 whitespace-nowrap aria-pressed:shadow-xs"
              >
                {t(mode ? "fileView.preview" : "fileView.edit")}
              </button>
            ))}
          </div>,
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
        <SearchPanel search={search} />
        <CodeMirror
          className="h-full"
          height="100%"
          theme={theme === "dark" ? "dark" : "light"}
          value={value}
          readOnly={preview || loading || blocked}
          extensions={extensions}
          onCreateEditor={setView}
          basicSetup={{
            searchKeymap: false,
            lineNumbers: !preview,
            foldGutter: !preview,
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
