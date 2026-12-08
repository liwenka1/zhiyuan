/**
 * 微信公众号 HTML 生成工具
 * 用于生成适配微信公众号编辑器的 HTML 内容
 * 样式基于统一的导出样式系统
 */

import { buildWechatStyleBundle } from "@/features/export/lib/styles";
import i18n from "@/lib/i18n";
import type { ExportLayoutConfig } from "@shared";

function normalizeWebUrl(value: string): string | undefined {
  if (!/^https?:\/\//i.test(value)) return;
  try {
    return new URL(value).href;
  } catch {
    return undefined;
  }
}

function isVisible(element: Element): boolean {
  // 模板没有布局，按导出 HTML 的行内样式判断。子节点可覆盖继承的 visibility。
  let visibility = "";
  for (let current: Element | null = element; current; current = current.parentElement) {
    const style = (current as HTMLElement).style;
    if (
      current.hasAttribute("hidden") ||
      style?.display === "none" ||
      style?.contentVisibility === "hidden" ||
      style?.opacity === "0"
    ) {
      return false;
    }
    if (!visibility && style?.visibility && /^(visible|hidden|collapse|initial)$/.test(style.visibility)) {
      visibility = style.visibility;
    }
  }
  return visibility !== "hidden" && visibility !== "collapse";
}

function readLinkLabel(link: Element): { text: string; hasMedia: boolean } | undefined {
  const parts: string[] = [];
  let hasMedia = false;
  function read(node: Node): void {
    if (node.nodeType === node.TEXT_NODE && node.parentElement && isVisible(node.parentElement)) {
      parts.push(node.textContent ?? "");
    }
    if (node.nodeType !== node.ELEMENT_NODE) return;
    const element = node as Element;
    let replacement: string | null = null;
    if (element.localName === "br") replacement = "\n";
    else if (element.localName === "img") replacement = element.getAttribute("alt") ?? "";
    else if (element.classList.contains("katex")) {
      replacement =
        element.querySelector(':scope > .katex-mathml annotation[encoding="application/x-tex"]')?.textContent ?? null;
    }
    if (replacement === null) {
      // A block inside the label also splits the copyable address when links are unwrapped.
      const display = (element as HTMLElement).style?.display;
      const block = display
        ? /^(block|flow-root|flex|grid|list-item|table)( |$)/.test(display)
        : element.matches("div, p, section, blockquote, ul, ol, li, table, h1, h2, h3, h4, h5, h6");
      if (block) parts.push("\n");
      element.childNodes.forEach(read);
      if (block) parts.push("\n");
    } else if (isVisible(element)) {
      parts.push(replacement);
      if (element.localName !== "br") hasMedia = true;
    }
  }
  read(link);
  const text = parts.join("").trim();
  if (!text && !hasMedia) {
    const styled = link.querySelectorAll("[hidden], [style]");
    if (!isVisible(link) || Array.from(styled).some((part) => !isVisible(part))) return undefined;
  }
  return { text, hasMedia };
}

function addLinkReferences(htmlContent: string): string {
  if (!/<a\s/i.test(htmlContent)) return htmlContent;

  const doc = new DOMParser().parseFromString("", "text/html");
  // 模板中的图片等资源不会因为处理链接而加载。
  const template = doc.createElement("template");
  template.innerHTML = htmlContent;
  const numberByUrl = new Map<string, number>();
  const references = doc.createElement("section");
  references.className = "wechat-link-references";

  for (const link of template.content.querySelectorAll("a[href]")) {
    const url = normalizeWebUrl(link.getAttribute("href")!.trim());
    if (!url || link.closest("pre, code, svg, math")) continue;
    const label = readLinkLabel(link);
    if (!label) continue;
    const labelIsUrl = normalizeWebUrl(label.text) === url;
    if (labelIsUrl && !/\s/u.test(label.text) && !label.hasMedia) continue;

    let number = numberByUrl.get(url);
    if (number === undefined) {
      number = numberByUrl.size + 1;
      numberByUrl.set(url, number);
      const entry = doc.createElement("p");
      const title = label.text && !labelIsUrl ? ` ${label.text.replace(/\s+/gu, " ")}` : "";
      entry.append(`[${number}]${title}`, doc.createElement("br"), url);
      references.append(entry);
    }

    // 微信粘贴时可能移除超链接，编号和文末网址都必须是链接以外的正文。
    const marker = doc.createElement("sup");
    marker.textContent = `[${number}]`;
    link.after(marker);
  }

  if (numberByUrl.size === 0) return htmlContent;
  const heading = doc.createElement("h2");
  heading.textContent = i18n.t("note:export.wechatReferences");
  references.prepend(heading);
  template.content.append(references);
  return template.innerHTML;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "'": "&#39;",
      '"': "&quot;"
    };
    return entities[char];
  });
}

/**
 * 生成适配微信公众号的 HTML 文档
 * 所有样式将被内联到 HTML 标签中
 * @param title 笔记标题
 * @param htmlContent HTML 内容
 * @param themeId 导出主题预设 ID，深色主题会自动 fallback 到 default 以保证可读性
 */
export function generateWechatHTMLDocument(
  title: string,
  htmlContent: string,
  themeId: string,
  layout?: Partial<ExportLayoutConfig>
): string {
  const { styles } = buildWechatStyleBundle(themeId, layout);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
${styles}
  </style>
</head>
<body>
${addLinkReferences(htmlContent)}
</body>
</html>`;
}

/**
 * 将 Markdown 内容转换为微信公众号格式的 HTML
 * 在渲染进程中直接处理，不需要通过 IPC
 */
export { markdownToHTML as markdownToWechatHTML } from "./markdown-processor";
