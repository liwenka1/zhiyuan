import { useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { staticDocument } from "./safe-html";
import { ParsedPreview } from "./parsed-preview";
import { PreviewReady, usePreviewReady } from "./preview-transition";

export default function SourcePreview({
  ext,
  source
}: {
  ext: "csv" | "tsv" | "html" | "htm" | "mdx";
  source: string;
}) {
  const { t } = useTranslation("note");
  const ready = useContext(PreviewReady);
  usePreviewReady(ext === "mdx");
  const html = useMemo(() => (ext === "html" || ext === "htm" ? staticDocument(source) : null), [ext, source]);
  if (ext === "csv" || ext === "tsv") return <ParsedPreview ext={ext} source={source} />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="text-muted-foreground bg-muted/50 px-4 py-1.5 text-xs">{t("fileView.static")}</p>
      {html ? (
        <iframe
          data-static-html
          className="w-full flex-1 border-0"
          sandbox=""
          referrerPolicy="no-referrer"
          aria-label={t("fileView.preview")}
          srcDoc={html}
          onLoad={ready}
        />
      ) : (
        <div data-static-mdx className="min-h-0 flex-1 overflow-auto">
          <article className="prose dark:prose-invert mx-auto max-w-3xl p-6 break-words select-text">
            <Markdown
              skipHtml
              remarkPlugins={[remarkGfm]}
              components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => <span>{alt}</span> }}
            >
              {source}
            </Markdown>
          </article>
        </div>
      )}
    </div>
  );
}
