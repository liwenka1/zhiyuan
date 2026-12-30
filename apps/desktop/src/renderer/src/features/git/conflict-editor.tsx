import { ItemMenu } from "@/components/app/item-menu";
import { MergeFileItems } from "./row-menu";
import { useMemo, useState } from "react";
import type { GitComparison } from "@shared/git";
import { useGitComparison } from "./use-git-comparison";
import { PreviewPane } from "../versions/preview-pane";
import { ChangeFile, revealChange, rowClass } from "../versions/columns";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { conflictBlocks, resolveBlocks } from "@shared/git-conflicts";
import { Button, IconButton } from "@/components/ui/button";
import { useGitActivity, type Resolution } from "./git-activity";
import { Comparison } from "../versions/comparison";
import { ChangeHeading } from "../versions/record-summary";

const warning = "text-orange-800 dark:text-orange-300 bg-orange-500/10";
const bar = "border-divider flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs";
const code = "select-text font-mono text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere";

// Only the preview changes while the user resolves a pull. A conflict from a
// terminal merge already has markers on disk, so offer a raw view as well.
export function FileConflict({ file, content }: { file: string; content: string }) {
  const git = useGitActivity();
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const [raw, setRaw] = useState(false);
  const virtual = git.pending?.plan.conflicts.find((c) => c.file === file);
  const text = virtual?.text ?? content;
  const blocks = useMemo(() => conflictBlocks(text), [text]);
  const draft = git.pending?.drafts.get(file);
  const resolved = useMemo(() => {
    if (!virtual || !draft?.done) return null;
    try {
      return resolveBlocks(text, draft.choices);
    } catch {
      return null;
    }
  }, [virtual, text, draft]);
  return (
    <div data-active-note data-file-conflict={file} className="flex h-full min-w-0 flex-col">
      <div className={bar + " " + (resolved === null ? warning : "bg-primary/5 text-primary")}>
        {resolved === null ? <AlertTriangle className="size-4" /> : <Check className="size-4" />}
        <span className="mr-auto">
          {resolved !== null
            ? t("draftReady")
            : blocks.length
              ? t("readOnly", { count: blocks.length })
              : t("conflicted")}
        </span>
        <Button size="xs" variant="ghost" data-git-conflict-raw onClick={() => setRaw(!raw)}>
          {t(raw ? (resolved !== null ? "result" : "preview") : virtual ? "original" : "raw")}
        </Button>
        <Button size="xs" data-git-open-conflict onClick={() => git.open(file)}>
          {t(resolved !== null ? "merge" : "resolve")}
        </Button>
      </div>
      <div className={"min-h-0 flex-1 overflow-auto p-5 " + code} tabIndex={0}>
        {raw || !blocks.length ? (
          content
        ) : resolved !== null ? (
          <div data-merge-draft>{resolved}</div>
        ) : (
          <>
            {blocks.map((block, i) => (
              <div key={block.start}>
                {text.slice(blocks[i - 1]?.end ?? 0, block.start)}
                <div className="border-divider my-2 overflow-hidden rounded-md border">
                  <div className="bg-primary/5 px-3 py-2">
                    <div className="text-primary mb-1 font-sans text-xs">{t("local")}</div>
                    {block.local || t("empty")}
                  </div>
                  <div className="border-divider border-t bg-emerald-500/5 px-3 py-2">
                    <div className="mb-1 font-sans text-xs text-emerald-700 dark:text-emerald-400">{t("remote")}</div>
                    {block.remote || t("empty")}
                  </div>
                </div>
              </div>
            ))}
            {text.slice(blocks.at(-1)!.end)}
          </>
        )}
      </div>
    </div>
  );
}

export function ConflictEditor({
  text,
  draft,
  update,
  busy,
  onResolve
}: {
  text: string;
  draft?: Resolution;
  update: (value: Resolution) => void;
  busy: boolean;
  onResolve?: (choices: string[]) => void;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const blocks = useMemo(() => conflictBlocks(text), [text]);
  const [pos, setPos] = useState(0);
  const [full, setFull] = useState(false);
  const block = blocks[pos];
  const choices = draft?.choices.length === blocks.length ? draft.choices : blocks.map(() => null);
  const remaining = choices.filter((c) => c === null).length;
  function navigate(next: number) {
    setFull(false);
    setPos(next);
  }
  function choose(value: string | null) {
    const next = [...choices];
    next[pos] = value;
    update({ choices: next, done: false });
    setFull(false);
  }
  const result = useMemo(() => {
    if (remaining) return null;
    try {
      return resolveBlocks(text, choices);
    } catch {
      return null;
    }
  }, [text, choices, remaining]);
  const markDone = () => {
    if (result === null) return;
    if (onResolve) onResolve(choices as string[]);
    else update({ choices, done: true });
  };
  if (!block) return null;
  return (
    <div data-conflict-editor className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {!full && (
        <>
          <div className={bar}>
            <strong className="mr-auto font-medium">{t("hunk", { index: pos + 1, count: blocks.length })}</strong>
            {remaining > 0 && <span className="text-muted-foreground">{t("remaining", { count: remaining })}</span>}
            <IconButton
              aria-label={t("previous")}
              data-conflict-prev
              disabled={pos === 0}
              onClick={() => navigate(pos - 1)}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              aria-label={t("next")}
              data-conflict-next
              disabled={pos === blocks.length - 1}
              onClick={() => navigate(pos + 1)}
            >
              <ChevronRight />
            </IconButton>
          </div>
          <div className="flex min-h-32 flex-1 flex-col">
            <Comparison
              hideNavigation
              key={pos}
              before={block.local}
              after={block.remote}
              left={t("local")}
              right={t("remote")}
            />
          </div>
          <div className={bar + " border-t"}>
            <Button size="xs" variant="outline" data-use-local disabled={busy} onClick={() => choose(block.local)}>
              {t("useLocal")}
            </Button>
            <Button size="xs" variant="outline" data-use-remote disabled={busy} onClick={() => choose(block.remote)}>
              {t("useRemote")}
            </Button>
            <Button
              size="xs"
              variant="outline"
              data-use-both
              disabled={busy}
              onClick={() => choose(block.local + block.remote)}
            >
              {t("useBoth")}
            </Button>
            <Button
              className="ml-auto"
              size="xs"
              variant="ghost"
              disabled={busy || choices[pos] === null}
              onClick={() => choose(null)}
            >
              {t("reset")}
            </Button>
          </div>
        </>
      )}
      <div className="flex min-h-36 flex-1 flex-col gap-2 px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span>{t(full ? "result" : "editBlock")}</span>
          <Button
            variant="ghost"
            data-conflict-preview
            size="xs"
            disabled={result === null}
            onClick={() => setFull(!full)}
          >
            {t(full ? "editBlock" : "previewResult")}
          </Button>
        </div>
        {full && result !== null ? (
          <pre tabIndex={0} data-conflict-result className={"min-h-0 flex-1 overflow-auto px-3 py-2 " + code}>
            {result}
          </pre>
        ) : (
          <textarea
            className={
              "border-input focus:border-ring min-h-16 flex-1 resize-none rounded-md border p-2 outline-none " + code
            }
            value={choices[pos] ?? ""}
            disabled={busy}
            aria-label={t("editBlock")}
            data-conflict-text
            onChange={(e) => choose(text.includes("\r\n") ? e.target.value.replaceAll("\n", "\r\n") : e.target.value)}
            placeholder={t("placeholder")}
          />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {choices[pos] === null && (
            <Button data-use-empty variant="ghost" size="xs" disabled={busy} onClick={() => choose("")}>
              {t("removeBlock")}
            </Button>
          )}
          {remaining > 0 && choices[pos] !== null && (
            <Button variant="outline" size="xs" onClick={() => setPos(choices.indexOf(null))}>
              {t("nextUnresolved")}
            </Button>
          )}
          {!remaining && result === null && <span className="text-destructive text-xs">{t("markers")}</span>}
          <Button data-conflict-done size="sm" disabled={busy || !!draft?.done || result === null} onClick={markDone}>
            <Check />
            {t(onResolve ? "saveStage" : draft?.done ? "resolved" : "markResolved")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function MergeFiles({
  selected,
  select,
  onOpened
}: {
  selected: string;
  select: (file: string) => void;
  onOpened: () => void;
}) {
  const { pending } = useGitActivity();
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  if (!pending) return null;
  const { plan, drafts } = pending;
  const conflicts = new Set(plan.conflicts.map((c) => c.file));
  const normal = plan.files.filter((f) => !conflicts.has(f.file));
  return (
    <>
      {([false, true] as const).map((done) => {
        const rows = plan.conflicts.filter((c) => !!drafts.get(c.file)?.done === done);
        if (!rows.length) return null;
        return (
          <section key={String(done)} className="mb-3">
            <h3 className="text-muted-foreground flex justify-between p-2 text-xs">
              {t(done ? "resolved" : "unresolved")}
              <span>{rows.length}</span>
            </h3>
            {rows.map(({ file }) => (
              <ItemMenu key={file} items={<MergeFileItems file={file} select={select} onOpened={onOpened} />}>
                <button
                  data-version-row
                  data-merge-file={file}
                  aria-current={selected === file}
                  ref={selected === file ? revealChange : undefined}
                  onClick={() => select(file)}
                  className="hover:bg-muted aria-current:bg-selection flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px]"
                >
                  {done ? (
                    <Check className="size-4 shrink-0 text-emerald-600" />
                  ) : (
                    <span className="w-4 shrink-0 text-center font-bold text-orange-600 dark:text-orange-400">!</span>
                  )}
                  <span className="wrap-anywhere">{file}</span>
                </button>
              </ItemMenu>
            ))}
          </section>
        );
      })}
      {!!normal.length && (
        <section>
          <h3 className="text-muted-foreground flex justify-between p-2 text-xs">
            {t("automatic")}
            <span>{normal.length}</span>
          </h3>
          {normal.map((f) => (
            <ItemMenu key={f.file} items={<MergeFileItems file={f.file} select={select} onOpened={onOpened} />}>
              <button
                type="button"
                className={rowClass}
                data-version-row
                data-merge-automatic={f.file}
                aria-current={f.file === selected}
                ref={f.file === selected ? revealChange : undefined}
                onClick={() => select(f.file)}
              >
                <ChangeFile file={f.file} code={f.code} />
              </button>
            </ItemMenu>
          ))}
        </section>
      )}
    </>
  );
}

function AutomaticChange({ diff }: { diff?: GitComparison }) {
  const { t } = useTranslation("editor", { keyPrefix: "git" });
  if (diff?.kind === "text")
    return (
      <Comparison
        before={diff.before}
        after={diff.after}
        left={t("pull.local")}
        right={diff.after === null ? t("deleted") : t("pull.result")}
      />
    );
  return <div className="text-muted-foreground m-auto p-6 text-center text-sm">{t(diff?.kind ?? "pull.changed")}</div>;
}

export function MergeReview({
  selected,
  select,
  busy,
  apply,
  cancel
}: {
  selected: string;
  select: (file: string) => void;
  busy: boolean;
  apply: () => void;
  cancel: () => void;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const { pending, save } = useGitActivity();
  const current = pending?.plan.conflicts.find((c) => c.file === selected);
  const row = current ? undefined : pending?.plan.files.find((f) => f.file === selected);
  const preview = useGitComparison({ row, plan: pending?.plan });
  if (!pending) return null;
  const { plan, drafts } = pending;
  const next = plan.conflicts.find((c) => !drafts.get(c.file)?.done);
  return (
    <article data-merge-review className="flex min-h-0 flex-1 flex-col">
      <PreviewPane pending={preview.pending} key={plan.key}>
        <div className={bar}>
          {selected ? <ChangeHeading key={selected} file={selected} /> : <strong>{t("merge")}</strong>}
          <span className="text-muted-foreground ml-auto min-w-0 truncate" title={plan.upstream}>
            {plan.upstream}
          </span>
        </div>
        <div className={bar + " " + warning}>{t("diverged", { ahead: plan.ahead, behind: plan.behind })}</div>
        {current ? (
          <ConflictEditor
            key={current.file}
            text={current.text}
            busy={busy}
            draft={drafts.get(current.file)}
            update={(value) => {
              const changed = new Map(drafts).set(current.file, value);
              save({ plan, drafts: changed });
              if (value.done) {
                const next = plan.conflicts.find((c) => !changed.get(c.file)?.done);
                if (next) select(next.file);
              }
            }}
          />
        ) : selected ? (
          <AutomaticChange key={selected} diff={preview.view} />
        ) : (
          <div className="text-muted-foreground m-auto max-w-lg p-6 text-center text-sm leading-relaxed">
            {t("cleanMerge", { branch: plan.branch, upstream: plan.upstream })}
          </div>
        )}
      </PreviewPane>
      <footer className="border-divider flex flex-wrap items-center justify-end gap-2 border-t p-3">
        <Button data-merge-cancel variant="outline" size="sm" disabled={busy} onClick={cancel}>
          {t("cancel")}
        </Button>
        <Button data-merge-apply size="sm" disabled={busy || !!next} onClick={apply}>
          {t("stageMerge")}
        </Button>
      </footer>
    </article>
  );
}
