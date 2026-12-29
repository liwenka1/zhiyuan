import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Nodes } from "mdast";
import { markdownParser } from "@shared/markdown-links";
import type { Topic } from "@shared/knowledge";
import { useKnowledge } from "./navigation";

// Only presentation elements are rendered here. No URLs, HTML, external media
// or navigation from agent output. Citations resolve through verified records.
export function Reader({ topic, text, loc }: { topic: Topic; text: string; loc?: string }) {
  const { l, inspectSource, state } = useKnowledge();
  const host = useRef<HTMLElement>(null);
  const [active, choose] = useState<number>();
  const tree = useMemo(() => markdownParser.parse(text), [text]);
  const current = active !== undefined ? topic.citations[active - 1] : undefined;
  useEffect(() => {
    if (loc) host.current?.querySelector("[data-kb-hit]")?.scrollIntoView({ block: "center" });
  }, [loc]);
  const stale =
    current &&
    !state.sources.some(
      (s) =>
        s.file === current.file &&
        s.version &&
        s.version === topic.sources.find((f) => f.file === current.file)?.version
    );
  function render(node: Nodes, key: number): ReactNode {
    const children = "children" in node ? node.children.map(render) : null;
    switch (node.type) {
      case "heading": {
        const Tag = node.depth === 1 ? "h1" : node.depth === 2 ? "h2" : "h3";
        return (
          <Tag key={key} className="mt-4 mb-2">
            {children}
          </Tag>
        );
      }
      case "paragraph":
        return <p key={key}>{children}</p>;
      case "list":
        return node.ordered ? <ol key={key}>{children}</ol> : <ul key={key}>{children}</ul>;
      case "listItem":
        return <li key={key}>{children}</li>;
      case "emphasis":
        return <em key={key}>{children}</em>;
      case "strong":
        return <strong key={key}>{children}</strong>;
      case "inlineCode":
        return <code key={key}>{node.value}</code>;
      case "code":
        return <pre key={key}>{node.value}</pre>;
      case "delete":
        return <del key={key}>{children}</del>;
      case "table":
        return (
          <div key={key} className="overflow-auto">
            <table>
              <tbody>{children}</tbody>
            </table>
          </div>
        );
      case "tableRow":
        return <tr key={key}>{children}</tr>;
      case "tableCell":
        return <td key={key}>{children}</td>;
      case "blockquote":
        return <blockquote key={key}>{children}</blockquote>;
      case "break":
        return <br key={key} />;
      case "thematicBreak":
        return <hr key={key} />;
      case "text":
        return node.value.split(/(\[\d+\])/g).map((value, i) => {
          const n = Number(value.slice(1, -1));
          const source = i % 2 === 1 && topic.citations[n - 1];
          return source ? (
            <button
              key={i}
              data-kb-footnote={n}
              type="button"
              title={source.file + " · " + source.loc}
              onClick={() => choose(active === n ? undefined : n)}
              className="text-primary hover:bg-selection mx-0.5 cursor-pointer rounded-sm px-0.5 font-medium"
            >
              {value}
            </button>
          ) : (
            value
          );
        });
      default:
        return "value" in node ? node.value : children;
    }
  }
  const line = Number(loc?.slice(1));
  return (
    <article ref={host} className="prose dark:prose-invert max-w-none text-[15px] leading-7 wrap-anywhere select-text">
      {tree.children.map((child, i) => {
        const hit = !!line && !!child.position && child.position.start.line <= line && child.position.end.line >= line;
        return (
          <div key={i} data-kb-hit={hit || undefined} className={hit ? "bg-selection" : undefined}>
            {render(child, i)}
          </div>
        );
      })}
      {current && (
        <div
          className="not-prose bg-background border-divider sticky bottom-0 z-10 rounded-lg border p-3 text-sm shadow-sm"
          data-kb-quote
        >
          <div className="text-muted-foreground flex items-center gap-2 text-xs">
            <b className="text-primary">[{active}]</b>
            <span className="min-w-0 flex-1 truncate">
              {current.file} · {current.loc}
            </span>
            <button className="cursor-pointer" onClick={() => choose(undefined)}>
              {l("收起", "Close")}
            </button>
          </div>
          <p className="my-2 max-h-28 overflow-auto">{current.text}</p>
          {stale ? (
            <span className="text-destructive text-xs">
              {l("旧版摘录，请核对最新来源", "Earlier excerpt. Check the latest source.")}
            </span>
          ) : (
            <button
              className="text-primary cursor-pointer text-xs"
              data-kb-follow
              onClick={() => inspectSource(current.file, current.loc)}
            >
              {l("查看上下文", "View in context")} ↗
            </button>
          )}
        </div>
      )}
    </article>
  );
}
