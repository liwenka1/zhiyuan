import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorView, keymap } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { MergeView } from "@codemirror/merge";
import { ChevronDown, ChevronUp, RotateCcw, Undo2 } from "lucide-react";
import { IconButton, Button } from "@/components/ui/button";
import { diffOptions, textChanges } from "@shared/text-changes";
import { SnapshotDiff } from "./snapshot-diff";
import "./comparison.css";

type Props = {
  before: string | null;
  after: string | null;
  left?: string;
  right: string;
  hideNavigation?: boolean;
  editable?: boolean;
  onChange?: (text: string) => void;
  initial?: string;
  answer?: boolean;
  pendingChange?: number;
  onNavigate?: () => void;
  onRestore?: (position: { fromA: number; fromB: number }, ordinal: number) => void;
};

export function Comparison({
  before,
  after,
  left,
  right,
  hideNavigation,
  editable,
  onChange,
  initial,
  answer,
  pendingChange,
  onNavigate,
  onRestore
}: Props) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const host = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const merge = useRef<MergeView | null>(null);
  const [position, setPosition] = useState(0);
  const [editableCount, setEditableCount] = useState(0);
  const [seed] = useState(initial ?? after ?? "");
  const [dirty, setDirty] = useState(seed !== after);
  const onUpdate = useRef(onChange);
  useEffect(() => {
    onUpdate.current = onChange;
  }, [onChange]);
  const original = before?.replace(/\r\n?/g, "\n") ?? null;
  const revised = after?.replace(/\r\n?/g, "\n") ?? "";
  const snapshot = !editable && after !== null ? (initial?.replace(/\r\n?/g, "\n") ?? revised) : null;
  const aLabel = left || t("before");
  const skip = t("excludeChange");
  const chunks = useMemo(
    () => (snapshot !== null && original !== null ? textChanges(original, snapshot) : null),
    [original, snapshot]
  );
  const count = chunks?.length ?? editableCount;
  useEffect(() => {
    const icon = arrow.current;
    if (!editable || !host.current || !icon || original === null || after === null) return;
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
          ...editor(right, false),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            const text = u.state.doc.toString();
            onUpdate.current?.(text);
            setDirty(text !== revised);
            setEditableCount(view.chunks.length);
            setPosition(0);
          })
        ]
      },
      diffConfig: diffOptions,
      revertControls: "a-to-b",
      renderRevertControl: () => {
        const button = document.createElement("button");
        button.type = "button";
        button.append(icon.cloneNode(true));
        button.setAttribute("aria-label", skip);
        button.addEventListener("click", (e) => {
          if (e.detail === 0) button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        return button;
      }
    });
    merge.current = view;
    setEditableCount(view.chunks.length);
    return () => {
      merge.current = null;
      view.destroy();
    };
  }, [original, seed, revised, after, editable, aLabel, right, skip]);

  function navigate(step: number) {
    if (!count) return;
    const next = position ? (position - 1 + step + count) % count : step > 0 ? 0 : count - 1;
    if (position !== next + 1) onNavigate?.();
    const view = merge.current;
    if (view) {
      const chunk = view.chunks[next];
      const pos = Math.min(chunk.fromB, view.b.state.doc.length);
      view.b.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    } else {
      const row = host.current?.querySelector<HTMLElement>(`[data-diff-change="${next}"]`);
      const scroller = row?.closest<HTMLElement>(".snapshot-diff");
      if (row && scroller) scroller.scrollTop = row.offsetTop - scroller.clientHeight / 2;
    }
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
          {!hideNavigation && (
            <>
              <span role="status" className="shrink-0 tabular-nums">
                {position ? position + " / " : ""}
                {t("changeCount", { count })}
              </span>
              <IconButton
                data-previous-change
                aria-label={t("previousChange")}
                disabled={!count}
                onClick={() => navigate(-1)}
              >
                <ChevronUp />
              </IconButton>
              <IconButton data-next-change aria-label={t("nextChange")} disabled={!count} onClick={() => navigate(1)}>
                <ChevronDown />
              </IconButton>
            </>
          )}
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
      <div ref={host} className="note-compare min-h-0 flex-1">
        {chunks && snapshot !== null && (
          <SnapshotDiff
            before={original}
            after={snapshot}
            left={aLabel}
            right={right}
            chunks={chunks}
            restoreLabel={t("restoreChange")}
            activeChange={position}
            pendingChange={pendingChange}
            onRestore={
              onRestore &&
              ((point, ordinal) => {
                setPosition(ordinal);
                onRestore(point, ordinal);
              })
            }
          />
        )}
      </div>
    </div>
  );
}
