import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorView, keymap } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { MergeView } from "@codemirror/merge";
import { ChevronDown, ChevronUp, RotateCcw, Undo2 } from "lucide-react";
import { IconButton, Button } from "@/components/ui/button";
import "./comparison.css";

type Props = {
  before: string | null;
  after: string | null;
  left?: string;
  right: string;
  editable?: boolean;
  onChange?: (text: string) => void;
  initial?: string;
  answer?: boolean;
  onRestore?: (position: { fromA: number; fromB: number }) => void;
};

// One outer scroll container. MergeView aligns corresponding lines even when the two columns wrap differently.
export function Comparison({ before, after, left, right, editable, onChange, initial, answer, onRestore }: Props) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const host = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const merge = useRef<MergeView | null>(null);
  const [position, setPosition] = useState(0);
  const [count, setCount] = useState(0);
  const [seed] = useState(initial ?? after ?? "");
  const [dirty, setDirty] = useState(seed !== after);
  const onUpdate = useRef(onChange);
  useEffect(() => {
    onUpdate.current = onChange;
  }, [onChange]);
  const restore = useRef(onRestore);
  useEffect(() => {
    restore.current = onRestore;
  }, [onRestore]);
  const canRestore = !!onRestore;
  const original = before?.replace(/\r\n?/g, "\n") ?? null;
  const revised = after?.replace(/\r\n?/g, "\n") ?? "";
  const aLabel = left || t("before");
  const skip = t(canRestore ? "restoreChange" : "excludeChange");
  useEffect(() => {
    const icon = arrow.current;
    if (!host.current || !icon || original === null || after === null) return;
    const readonly = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
    const editor = (name: string, readOnly: boolean) => [
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": name, spellcheck: "false" }),
      ...(readOnly ? readonly : [history(), keymap.of([...historyKeymap, ...defaultKeymap])])
    ];
    const view = new MergeView({
      parent: host.current,
      a: { doc: original, extensions: editor(aLabel, true) },
      b: {
        doc: seed,
        extensions: [
          ...editor(right, !editable),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            const text = u.state.doc.toString();
            onUpdate.current?.(text);
            setDirty(text !== revised);
            setCount(view.chunks.length);
            setPosition(0);
          })
        ]
      },
      diffConfig: { scanLimit: 1000, timeout: 400 },
      revertControls: editable || canRestore ? "a-to-b" : undefined,
      renderRevertControl: () => {
        const button = document.createElement("button");
        button.type = "button";
        button.append(icon.cloneNode(true));
        button.setAttribute("aria-label", skip);
        if (canRestore) {
          button.addEventListener("mousedown", (e) => e.stopPropagation());
          button.addEventListener("click", () => {
            const chunk = view.chunks[Number(button.dataset.chunk)];
            if (chunk) restore.current?.({ fromA: chunk.fromA, fromB: chunk.fromB });
          });
        } else
          button.addEventListener("click", (e) => {
            if (e.detail === 0) button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          });
        return button;
      }
    });
    merge.current = view;
    setCount(view.chunks.length);
    return () => {
      merge.current = null;
      view.destroy();
    };
  }, [original, seed, revised, after, editable, aLabel, right, skip, canRestore]);

  function navigate(step: number) {
    const view = merge.current;
    if (!view?.chunks.length) return;
    const next = position
      ? (position - 1 + step + view.chunks.length) % view.chunks.length
      : step > 0
        ? 0
        : view.chunks.length - 1;
    const chunk = view.chunks[next];
    const pos = Math.min(chunk.fromB, view.b.state.doc.length);
    view.b.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    setPosition(next + 1);
  }
  if (original === null || after === null) {
    const content = after ?? original ?? "";
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-single-result>
        <div className="border-border text-muted-foreground flex h-10 shrink-0 items-center gap-2 border-b px-5 text-xs">
          {!answer && (
            <span className={after === null ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}>
              {after === null ? "−" : "+"} {content.split("\n").length}
            </span>
          )}
          <span className="truncate">{right}</span>
        </div>
        {editable ? (
          <textarea
            className="min-h-0 flex-1 resize-none px-[7%] py-6 font-sans text-[15px] leading-7 outline-none"
            aria-label={right}
            data-draft-text
            defaultValue={seed}
            onChange={(e) => onUpdate.current?.(e.target.value)}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto px-[7%] py-6" tabIndex={0}>
            <div
              dir="auto"
              className={
                "mx-auto max-w-3xl text-[15px] leading-7 wrap-anywhere whitespace-pre-wrap select-text " +
                (answer
                  ? ""
                  : after === null
                    ? "border-destructive/50 border-l-2 pl-5"
                    : "border-l-2 border-emerald-500/60 pl-5")
              }
            >
              {content}
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-comparison>
      <div className="border-border text-muted-foreground grid h-10 shrink-0 grid-cols-2 items-center border-b text-xs">
        <div className="flex min-w-0 items-center gap-2 px-4">
          <span className="min-w-0 flex-1 truncate" dir="auto">
            {aLabel}
          </span>
          <span className="tabular-nums">
            {position ? position + " / " : ""}
            {t("changeCount", { count })}
          </span>
          <IconButton aria-label={t("previousChange")} disabled={!count} onClick={() => navigate(-1)}>
            <ChevronUp />
          </IconButton>
          <IconButton data-next-change aria-label={t("nextChange")} disabled={!count} onClick={() => navigate(1)}>
            <ChevronDown />
          </IconButton>
        </div>
        <div className="border-border flex min-w-0 items-center gap-2 border-l px-4">
          <span className="flex-1 truncate">{right}</span>
          {editable && dirty && (
            <Button
              size="xs"
              variant="ghost"
              data-reset-changes
              onClick={() => {
                const view = merge.current?.b;
                if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: revised } });
              }}
            >
              <RotateCcw />
              {t("resetChanges")}
            </Button>
          )}
        </div>
      </div>
      <span hidden>
        <Undo2 aria-hidden ref={arrow} size={15} />
      </span>
      <div ref={host} className="note-compare min-h-0 flex-1" />
    </div>
  );
}
