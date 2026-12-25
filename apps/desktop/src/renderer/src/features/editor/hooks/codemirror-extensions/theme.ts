import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { sourceLayout, sourceHighlighting } from "./source-theme";

const markdownLayout = {
  // 活动行
  ".cm-activeLine": {
    backgroundColor: "transparent"
  },

  // 行号槽
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    border: "none"
  },
  ".cm-activeLineGutter": {
    backgroundColor: "transparent"
  },

  // 折叠
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    border: "none",
    color: "var(--muted-foreground)"
  }
};

/**
 * 创建使用项目 CSS 变量的自定义编辑器主题
 */
export function createCustomTheme(isDark: boolean, mode: "markdown" | "code" | "text" = "markdown"): Extension {
  const source = mode !== "markdown";
  const fontSize = mode === "code" ? "calc(var(--editor-font-size) * 0.875)" : "var(--editor-font-size)";
  const baseTheme = EditorView.theme(
    {
      // 编辑器容器
      "&": {
        height: source ? "100%" : "auto",
        ...(source && { colorScheme: isDark ? "dark" : "light", fontSize }),
        backgroundColor: "var(--background)",
        color: "var(--foreground)"
      },
      "&.cm-focused": {
        outline: "none"
      },
      // Markdown 由外层滚动。源码的行号、折叠栏与正文共用 CodeMirror 的滚动区域。
      ".cm-content": {
        caretColor: "var(--foreground)",
        padding: source
          ? "0.375rem 0 var(--editor-bottom-space)"
          : "0 var(--editor-padding) var(--editor-bottom-space)",
        fontFamily: mode === "code" ? "var(--editor-font-mono)" : "var(--editor-font)",
        fontSize,
        lineHeight: "var(--editor-line-height)",
        letterSpacing: mode === "code" ? "normal" : "var(--editor-letter-spacing)"
      },
      ".cm-scroller": {
        overflow: source ? "auto" : "visible"
      },
      ".cm-line": {
        padding: source ? "0 var(--editor-padding)" : "0"
      },

      // 光标
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "var(--foreground)"
      },

      // 占位符
      ".cm-placeholder": {
        color: "var(--muted-foreground)",
        fontStyle: "normal"
      },

      // 选中文本
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: "color-mix(in srgb, var(--primary) 40%, transparent)"
        },

      // 括号匹配
      ".cm-matchingBracket": {
        backgroundColor: "var(--muted)",
        outline: "1px solid var(--border)",
        borderRadius: "2px"
      },
      ".cm-nonmatchingBracket": {
        backgroundColor: "color-mix(in srgb, var(--destructive) 10%, transparent)",
        outline: "1px solid var(--destructive)",
        borderRadius: "2px"
      },

      ...(source ? sourceLayout : markdownLayout),

      // 提示框
      ".cm-tooltip": {
        backgroundColor: "var(--popover)",
        color: "var(--popover-foreground)",
        border: "1px solid var(--border)"
      },
      ".cm-tooltip .cm-tooltip-arrow:before": {
        borderTopColor: "var(--border)"
      },
      ".cm-tooltip .cm-tooltip-arrow:after": {
        borderTopColor: "var(--popover)"
      },
      ".cm-tooltip.cm-tooltip-autocomplete": {
        backgroundColor: "var(--popover)",
        color: "var(--popover-foreground)",
        border: "1px solid var(--border)",
        borderRadius: "calc(var(--radius) + 2px)",
        boxShadow: "0 12px 32px color-mix(in srgb, var(--foreground) 10%, transparent)",
        padding: "0.25rem",
        overflow: "hidden"
      },
      ".cm-tooltip-autocomplete > ul": {
        fontFamily: "var(--editor-font)",
        padding: "0",
        maxHeight: "16rem"
      },
      ".cm-tooltip-autocomplete ul li": {
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        margin: "0",
        padding: "0.375rem 0.5rem",
        borderRadius: "calc(var(--radius) - 2px)",
        color: "var(--popover-foreground)"
      },
      ".cm-tooltip-autocomplete ul li[aria-selected]": {
        backgroundColor: "var(--accent)",
        color: "var(--accent-foreground)"
      },
      ".cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail": {
        color: "color-mix(in srgb, var(--accent-foreground) 70%, transparent)"
      },
      ".cm-tooltip-autocomplete ul li[aria-selected] .cm-completionIcon": {
        color: "var(--accent-foreground)",
        opacity: "0.9"
      },
      ".cm-completionLabel": {
        color: "inherit"
      },
      ".cm-completionMatchedText": {
        color: "var(--primary)",
        fontWeight: "600",
        textDecoration: "none"
      },
      ".cm-completionDetail": {
        color: "var(--muted-foreground)",
        fontStyle: "normal"
      },
      ".cm-completionIcon": {
        color: "var(--muted-foreground)",
        opacity: "0.8"
      },
      ".cm-completionIcon:after": {
        color: "inherit"
      }
    },
    { dark: isDark }
  );

  if (source) return [baseTheme, sourceHighlighting];

  // Markdown 语法高亮样式
  const highlightStyle = HighlightStyle.define([
    // 标题
    { tag: tags.heading1, fontWeight: "700", color: "var(--editor-title)" },
    { tag: tags.heading2, fontWeight: "700", color: "var(--editor-title)" },
    { tag: tags.heading3, fontWeight: "600", color: "var(--editor-title)" },
    { tag: tags.heading4, fontWeight: "600", color: "var(--editor-title)" },
    { tag: tags.heading5, fontWeight: "600", color: "var(--editor-title)" },
    { tag: tags.heading6, fontWeight: "600", color: "var(--editor-title)" },

    // 标题标记
    { tag: tags.heading, color: "var(--editor-title)" },

    // 粗体
    { tag: tags.strong, color: "var(--editor-strong)" },

    // 斜体
    { tag: tags.emphasis, color: "var(--editor-emphasis)" },

    // 删除线
    { tag: tags.strikethrough, color: "var(--editor-strikethrough)" },

    // 链接
    { tag: tags.link, color: "var(--editor-link)" },
    { tag: tags.url, color: "var(--editor-url)" },

    // 行内代码
    { tag: tags.monospace, fontFamily: "ui-monospace, monospace", color: "var(--editor-code)" },

    // 引用
    { tag: tags.quote, color: "var(--editor-quote)" },

    // 列表标记
    { tag: tags.list, color: "var(--editor-list)" },

    // 分割线
    { tag: tags.contentSeparator, color: "var(--editor-hr)" },

    // HTML标签和属性
    { tag: tags.tagName, color: "var(--editor-tag)" },
    { tag: tags.attributeName, color: "var(--editor-attribute)" },
    { tag: tags.attributeValue, color: "var(--editor-string)" },

    // 字符串
    { tag: tags.string, color: "var(--editor-string)" },

    // 关键字
    { tag: tags.keyword, color: "var(--editor-title)", fontWeight: "500" },

    // 注释和元信息
    { tag: tags.comment, color: "var(--editor-comment)", fontStyle: "italic" },

    // 标点符号
    { tag: tags.punctuation, color: "var(--tertiary-foreground)" },
    { tag: tags.bracket, color: "var(--tertiary-foreground)" },

    // 错误
    { tag: tags.invalid, color: "var(--destructive)", textDecoration: "underline wavy" }
  ]);

  return [baseTheme, syntaxHighlighting(highlightStyle)];
}
