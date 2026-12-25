import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

// 行号与正文使用同一行底色，折行时行号对齐第一行。
const currentLine = "color-mix(in srgb, var(--muted) 75%, transparent)";
export const sourceLayout = {
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    border: "none",
    fontFamily: "var(--editor-font-mono)",
    lineHeight: "calc(1em * var(--editor-line-height))",
    fontVariantNumeric: "tabular-nums",
    letterSpacing: "normal"
  },
  ".cm-lineNumbers .cm-gutterElement": {
    fontSize: "calc(var(--editor-font-size) * 0.8125)",
    minWidth: "2.5rem",
    padding: "0 0.375rem 0 var(--editor-padding)"
  },
  ".cm-foldGutter .cm-gutterElement": { width: "1rem", textAlign: "center" },
  ".cm-foldGutter .cm-gutterElement:hover": { color: "var(--foreground)" },
  ".cm-foldGutter span": {
    display: "inline-block",
    width: "0.45rem",
    height: "0.45rem",
    padding: "0",
    verticalAlign: "0.1em",
    borderRight: "1.5px solid currentColor",
    borderBottom: "1.5px solid currentColor",
    transform: "rotate(-45deg)"
  },
  ".cm-foldGutter .cm-foldOpen": { transform: "translateY(-0.1em) rotate(45deg)" },
  ".cm-gutters + .cm-content .cm-line": { paddingLeft: "0.5rem" },
  ".cm-activeLine": { backgroundColor: currentLine },
  ".cm-activeLineGutter": { backgroundColor: currentLine, color: "var(--foreground)" },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 13%, transparent)" },
  ".cm-content[contenteditable=false]": { cursor: "text", userSelect: "text" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    color: "var(--foreground)",
    border: "1px solid var(--border)",
    borderRadius: "calc(var(--radius) - 4px)"
  }
};

// 小字号的红、绿、橙色混入前景色，保证浅色和深色下都易读。
export const sourceHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.heading, tags.meta], color: "var(--editor-meta)", fontWeight: "500" },
    { tag: [tags.string, tags.attributeValue, tags.monospace], color: "var(--editor-string)" },
    {
      tag: [tags.number, tags.bool, tags.null, tags.atom, tags.regexp, tags.escape],
      color: "color-mix(in srgb, var(--editor-code) 67%, var(--foreground))"
    },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.link, tags.url],
      color: "color-mix(in srgb, var(--editor-link) 66%, var(--foreground))"
    },
    { tag: [tags.typeName, tags.className, tags.tagName, tags.namespace], color: "var(--editor-tag)" },
    {
      tag: [tags.propertyName, tags.attributeName],
      color: "color-mix(in srgb, var(--editor-attribute) 58%, var(--foreground))"
    },
    { tag: [tags.punctuation, tags.operator], color: "var(--tertiary-foreground)" },
    { tag: tags.comment, color: "var(--muted-foreground)", fontStyle: "italic" },
    { tag: tags.invalid, color: "var(--destructive)", textDecoration: "underline wavy" }
  ])
);
