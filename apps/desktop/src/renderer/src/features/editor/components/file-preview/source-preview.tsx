import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { StaticReader } from "./static-reader";
import { TextFind } from "./text-reader-find";
import { useReadingScroll } from "./reading-position";
import { ParsedPreview } from "./parsed-preview";
import { usePreviewReady } from "./preview-transition";

export default function SourcePreview({
  ext,
  source,
  tools
}: {
  ext: "csv" | "tsv" | "html" | "htm" | "mdx";
  source: string;
  tools?: HTMLElement | null;
}) {
  const { t } = useTranslation("note");
  const viewport = useRef<HTMLDivElement>(null);
  const pages = useMemo(() => [source], [source]);
  useReadingScroll(viewport, "mdx", ext === "mdx");
  usePreviewReady(ext === "mdx");
  if (ext === "csv" || ext === "tsv") return <ParsedPreview ext={ext} source={source} tools={tools} />;
  if (ext !== "mdx") return <StaticReader pages={pages} title={t("fileView.preview")} tools={tools} sourceMode />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TextFind tools={tools} viewport={viewport} content={source} />
      <div ref={viewport} data-static-mdx tabIndex={0} className="min-h-0 flex-1 overflow-auto outline-none">
        <article
          className="prose dark:prose-invert max-w-none break-words select-text"
          style={{ padding: "0 var(--editor-padding) var(--editor-bottom-space)" }}
        >
          <Markdown
            skipHtml
            remarkPlugins={[remarkGfm]}
            components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => <span>{alt}</span> }}
          >
            {source}
          </Markdown>
        </article>
      </div>
    </div>
  );
}
