import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { extension } from "@shared/workspace-files";
import type { Note } from "@/types";
import { staticDocument } from "./safe-html";
import { PageControls } from "./page-controls";
import { FileUnavailable } from "./file-unavailable";
import { usePreviewReady } from "./preview-transition";

function pagesFor(html: string, ext: string) {
  if (ext === "pptx" || ext === "odp") {
    const template = document.createElement("template");
    template.innerHTML = html;
    const slides = template.content.querySelectorAll("section.slide");
    if (slides.length) return Array.from(slides, (slide) => slide.innerHTML);
  }
  return [html];
}

export function OfficeView({ html, file, tools }: { html: string; file: Note; tools?: HTMLElement | null }) {
  const { t } = useTranslation("note");
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState(false);
  usePreviewReady(loaded);
  const pages = useMemo(() => pagesFor(html, extension(file.id)), [html, file.id]);
  const source = useMemo(() => {
    try {
      return staticDocument(pages[page - 1]);
    } catch {
      return null;
    }
  }, [pages, page]);
  if (!source) return <FileUnavailable file={file} failed />;
  return (
    <div data-office-preview className="flex h-full w-full min-w-0 flex-col">
      {tools &&
        pages.length > 1 &&
        createPortal(<PageControls page={page} count={pages.length} onPage={setPage} />, tools)}
      <p className="text-muted-foreground bg-muted/50 px-4 py-1.5 text-xs">{t("fileView.contentOnly")}</p>
      <iframe
        key={page}
        sandbox=""
        referrerPolicy="no-referrer"
        aria-label={file.title}
        className="min-h-0 w-full flex-1 border-0"
        srcDoc={source}
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}
