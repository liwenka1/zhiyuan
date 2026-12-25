import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { workspaceFileExtensions } from "@shared/workspace-files";
import { FileTypeIcon, WorkspaceFileIcon } from "@/components/app/workspace-file-icon";

const file = (id: string) => renderToStaticMarkup(createElement(WorkspaceFileIcon, { id }));

it("covers every workspace extension and shows the same icon in the filter", () => {
  for (const ext of workspaceFileExtensions) {
    const icon = file(`notes/文件.${ext.toUpperCase()}`);
    expect(icon, ext).toMatch(/data-file-icon="(?!file")[\w-]+"/);
    expect(icon, ext).not.toMatch(/<img|<video|title=/);
    expect(renderToStaticMarkup(createElement(FileTypeIcon, { type: `.${ext}` }))).toBe(icon);
  }
});

it.each([
  ["folder/README.md", "readme"],
  ["folder/ReadMe.MARKDOWN", "readme"],
  ["notes.markdown", "markdown"],
  ["PACKAGE.JSON", "nodejs"],
  ["package.json/other.json", "json"],
  ["tsconfig.json", "tsconfig"],
  ["doc.PDF", "pdf"],
  ["sheet.XLSX", "table"],
  ["slides.pptx", "powerpoint"],
  ["book.epub", "epub"],
  ["app.TSX", "react_ts"],
  ["publish.mjs", "javascript"],
  ["index.ts", "typescript"],
  ["picture.apng", "image"],
  ["voice.oga", "audio"],
  ["voice.ogg", "audio"],
  ["clip.ogv", "video"],
  ["draft", "markdown"],
  ["unknown.constructor", "file"]
])("maps %s to %s", (id, expected) => {
  expect(file(id)).toContain(`data-file-icon="${expected}"`);
});
