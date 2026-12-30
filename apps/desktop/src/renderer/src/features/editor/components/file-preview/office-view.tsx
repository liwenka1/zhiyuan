import { useMemo } from "react";
import { extension } from "@shared/workspace-files";
import type { Note } from "@/types";
import { StaticReader } from "./static-reader";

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
  const ext = extension(file.id);
  const pages = useMemo(() => pagesFor(html, ext), [html, ext]);
  return <StaticReader book={ext === "epub"} title={file.title} pages={pages} tools={tools} />;
}
