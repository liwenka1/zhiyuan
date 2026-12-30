import { useCallback, useLayoutEffect, useState, type RefObject } from "react";
import { PreviewFind } from "./preview-find";
import { revealRange, textRanges } from "./text-find";

type Props = {
  viewport: RefObject<HTMLDivElement | null>;
  tools?: HTMLElement | null;
  exported?: boolean;
  frame?: Document;
  content?: string;
};
export function TextFind({ viewport, tools, exported, frame, content }: Props) {
  const [range, pick] = useState<Range>();
  const scan = useCallback(
    (query: string) => {
      const el = readViewport(viewport);
      if (!content || !el) return { hits: [] };
      const target = exported ? frame?.body : el;
      return target ? textRanges(target, query) : { hits: [] };
    },
    [viewport, content, exported, frame]
  );
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !range) return;
    const frame = exported ? el.querySelector("iframe") : null;
    const target = frame?.contentDocument?.body ?? el;
    if (!target.contains(range.startContainer)) return;
    return revealRange(target, range, el, frame);
  }, [range, viewport, exported]);
  return (
    <PreviewFind frame={frame} tools={tools} focus={viewport} scan={scan} select={(next) => pick(next?.cloneRange())} />
  );
}

function readViewport(ref: RefObject<HTMLDivElement | null>) {
  return ref.current;
}
