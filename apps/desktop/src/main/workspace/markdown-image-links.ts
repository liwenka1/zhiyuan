import path from "node:path";
import { parseFragment } from "parse5";
import { visit } from "unist-util-visit";
import { getMarkdownImageDestinations, markdownParser } from "@shared/markdown-links";
import { decodeResourcePath, isRelativePath, splitResourceReference } from "@shared/resource-path";
import { getLocalMediaType } from "../security/local-file";

export { rewriteMarkdownDestinations } from "@shared/markdown-links";

function positionedHtml(source: string, value: string) {
  if (source === value) return value;
  // Markdown strips blockquote markers and list indentation. Pad them back as spaces
  // so the HTML parser's attribute offsets still address the original Markdown.
  const lines = source.split(/(\r\n|[\r\n])/);
  const content = value.split(/\r\n|[\r\n]/);
  if (lines.length !== content.length * 2 - 1) return;
  for (const [i, line] of content.entries()) {
    const raw = lines[i * 2];
    if (!raw.endsWith(line)) return;
    lines[i * 2] = line.padStart(raw.length);
  }
  return lines.join("");
}

function htmlImages(markdown: string) {
  const images: Array<{ url: string; start: number; end: number }> = [];
  if (!/<img[\s/>]/i.test(markdown)) return images;
  visit(markdownParser.parse(markdown), "html", (node) => {
    const offset = node.position?.start.offset;
    if (offset === undefined || !/<img[\s/>]/i.test(node.value)) return;
    const html = positionedHtml(markdown.slice(offset, node.position?.end.offset), node.value);
    if (!html) return;
    const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
    const pending = [...fragment.childNodes];
    while (pending.length) {
      const element = pending.pop()!;
      if (!("tagName" in element)) continue;
      for (const child of element.childNodes) pending.push(child);
      if (element.tagName !== "img") continue;
      const url = element.attrs.find((attr) => attr.name === "src")?.value.trim();
      const attribute = element.sourceCodeLocation?.attrs?.src;
      if (!url || !attribute) continue;
      const raw = html.slice(attribute.startOffset, attribute.endOffset);
      const prefix = /^src\s*=\s*(["']?)/i.exec(raw);
      if (!prefix) continue;
      images.push({
        url,
        start: offset + attribute.startOffset + prefix[0].length,
        end: offset + attribute.endOffset - prefix[1].length
      });
    }
  });
  return images;
}

export function relativeImageLinks(markdown: string) {
  const links = [...getMarkdownImageDestinations(markdown), ...htmlImages(markdown)];
  return links
    .sort((a, b) => a.start - b.start)
    .flatMap(({ start, end, url }) => {
      if (!isRelativePath(url)) return [];
      const { pathname, suffix } = splitResourceReference(url);
      const imagePath = decodeResourcePath(pathname.replaceAll("\\", "/"));
      return getLocalMediaType(imagePath)?.startsWith("image/") ? [{ start, end, imagePath, suffix }] : [];
    });
}

export function relativeImageUrl(relativePath: string, suffix: string): string {
  const escape = (c: string) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
  const encodedPath = relativePath
    .split(path.sep)
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, escape))
    .join("/");
  // Keep query and fragment semantics in both Markdown destinations and HTML attributes.
  const encodedSuffix = suffix
    .replaceAll("&", "&amp;")
    .replace(/[\s"'<>\\()]/g, (c) => encodeURIComponent(c).replace(/['()]/g, escape));
  return (encodedPath.startsWith("../") ? "" : "./") + encodedPath + encodedSuffix;
}
