/**
 * Markdown 分割工具
 * 按分割线（thematic break）分割 Markdown 内容
 */

import remarkStringify from "remark-stringify";
import type { Root, Definition, FootnoteDefinition } from "mdast";
import { visit } from "unist-util-visit";
import { markdownParser } from "@shared/markdown-links";

const processor = markdownParser().use(remarkStringify);

/**
 * 按分割线分割 Markdown
 * @param markdown Markdown 内容
 * @returns 分割后的 Markdown 数组
 */
export function splitMarkdownByHr(markdown: string): string[] {
  const ast = processor.parse(markdown);
  const definitions = new Map<string, Definition | FootnoteDefinition>();
  visit(ast, ["definition", "footnoteDefinition"] as const, (node) => {
    const key = `${node.type}:${node.identifier}`;
    if (!definitions.has(key)) definitions.set(key, node);
  });

  const sections: Root[] = [];
  let page: Root = { type: "root", children: [] };
  for (const node of ast.children) {
    if (node.type === "thematicBreak") {
      if (page.children.length) sections.push(page);
      page = { type: "root", children: [] };
    } else if (node.type !== "definition" && node.type !== "footnoteDefinition") {
      page.children.push(node);
    }
  }
  if (page.children.length) sections.push(page);

  return sections.map((section) => {
    // References are scoped to the original note. Give each page the definitions it uses,
    // including any links, images or other footnotes referenced inside its footnotes.
    const needed = new Set<Definition | FootnoteDefinition>();
    const collectReferences = (tree: Root | FootnoteDefinition) => {
      visit(tree, ["linkReference", "imageReference", "footnoteReference"] as const, (node) => {
        const type = node.type === "footnoteReference" ? "footnoteDefinition" : "definition";
        const definition = definitions.get(`${type}:${node.identifier}`);
        if (definition) needed.add(definition);
      });
    };
    collectReferences(section);
    for (const definition of needed) {
      if (definition.type === "footnoteDefinition") collectReferences(definition);
    }
    return processor.stringify({ type: "root", children: [...needed, ...section.children] });
  });
}
