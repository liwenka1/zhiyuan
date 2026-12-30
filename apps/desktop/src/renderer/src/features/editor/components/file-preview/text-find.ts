import { MAX_HITS, type Matches } from "./preview-find";

// Literal, case-insensitive matching without converting the source to a different length.
export function literal(query: string) {
  return new RegExp(query.replace(/[.*+?^{}()|[\]\\$]/g, "\\$&"), "giu");
}

export function textRanges(root: HTMLElement, query: string): Matches<Range> {
  const doc = root.ownerDocument;
  const cursor = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits: Range[] = [];
  const pattern = literal(query);
  if (!query) return { hits };
  // A PDF word or a formatted phrase can be spread over several text nodes.
  const parts: Text[] = [];
  const starts: number[] = [];
  const chunks: string[] = [];
  let block: Element | null | undefined;
  let length = 0;
  for (let node = cursor.nextNode(); node; node = cursor.nextNode()) {
    if (!node.nodeValue || node.parentElement?.closest("style,script,button,[hidden]")) continue;
    const next = node.parentElement?.closest("p,div,li,pre,tr,td,th,h1,h2,h3,h4,h5,h6,blockquote");
    if (parts.length && block !== next) {
      chunks.push("\n");
      length++;
    }
    block = next;
    chunks.push(node.nodeValue);
    starts.push(length);
    parts.push(node as Text);
    length += node.nodeValue.length;
  }
  const source = chunks.join("");
  let part = 0;
  for (const match of source.matchAll(pattern)) {
    if (hits.length === MAX_HITS) return { hits, partial: true };
    const range = doc.createRange();
    const end = match.index + match[0].length;
    while (starts[part + 1] <= match.index) part++;
    range.setStart(parts[part], match.index - starts[part]);
    while (starts[part + 1] < end) part++;
    range.setEnd(parts[part], end - starts[part]);
    hits.push(range);
  }
  return { hits };
}

export function revealRange(
  root: HTMLElement,
  range: Range,
  viewport: HTMLElement,
  embedded?: HTMLIFrameElement | null
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  if (!win || !root.contains(range.startContainer)) return;
  const registry = win.CSS.highlights;
  const style = embedded && doc.createElement("style");
  if (style) {
    style.textContent = "::highlight(preview-match){background-color:#f6c444;color:#231b06}";
    doc.head.append(style);
  }
  const marker = new win.Highlight(range);
  registry.set("preview-match", marker);
  const rect = range.getBoundingClientRect();
  const frame = viewport === doc.scrollingElement ? { top: 0, left: 0 } : viewport.getBoundingClientRect();
  viewport.scrollTop +=
    rect.top + (embedded?.getBoundingClientRect().top ?? 0) - frame.top - (viewport.clientHeight - rect.height) / 2;
  if (rect.left < frame.left || rect.right > frame.left + viewport.clientWidth)
    viewport.scrollLeft += rect.left - frame.left - 40;
  return () => {
    style?.remove();
    if (registry.get("preview-match") === marker) registry.delete("preview-match");
  };
}
