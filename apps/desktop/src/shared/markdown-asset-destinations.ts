import { parseFragment } from "parse5";
import { visit } from "unist-util-visit";
import { getMarkdownDestinations, markdownParser } from "./markdown-links";

/** Keep an encoded URL valid in both a Markdown destination and an HTML attribute. */
export function escapeMarkdownAssetUrl(url: string): string {
  return url
    .replaceAll("&", "&amp;")
    .replace(/[\s"'<>`\\()]/g, (char) =>
      encodeURIComponent(char).replace(/['()]/g, (literal) => "%" + literal.charCodeAt(0).toString(16).toUpperCase())
    );
}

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

export function getMarkdownAssetDestinations(
  source: string,
  options: { includeLinks?: boolean; workspacePath?: string | null } = {}
) {
  // remark measures offsets after a leading BOM. All returned ranges address the caller's original text.
  const offset = source.startsWith("\uFEFF") ? 1 : 0;
  const markdown = source.slice(offset);
  const destinations = [
    ...getMarkdownDestinations(markdown, !!options.includeLinks, options.workspacePath).map((link) => ({
      ...link,
      syntax: "markdown" as const
    })),
    ...htmlImages(markdown).map((image) => ({ ...image, syntax: "html" as const }))
  ].sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  return destinations.flatMap(({ start, end, url, syntax }) => {
    // A repaired bare filename can itself contain an HTML-looking fragment.
    if (start < previousEnd) return [];
    previousEnd = end;
    return [{ start: start + offset, end: end + offset, url, syntax, originalUrl: markdown.slice(start, end) }];
  });
}
