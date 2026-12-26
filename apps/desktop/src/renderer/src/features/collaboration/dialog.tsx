import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorView } from "@codemirror/view";
import { BookOpenCheck, ChevronDown, Check, Copy, FilePlus2, TextQuote, Undo2 } from "lucide-react";
import { toast } from "sonner";
import type { Decision, NoteScope, ReviewSession, ShareNotes, Suggestion } from "@shared/collaboration";
import { workspaceFileKind } from "@shared/workspace-files";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useNoteStore, useWorkspaceStore, flushAllDebouncedSaves } from "@/stores";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { joinWorkspacePath, parentFolderId } from "@/lib/workspace-paths";
import { exportIpc } from "@/ipc";
import { CodexConnectionPanel } from "./codex-connection";
import { ScopeList } from "./scope-list";
import { useReviewIndicator } from "./entry";

function scopeChoices(folder?: string): ShareNotes[] {
  const { notes, getSelectedNote } = useNoteStore.getState();
  const ids = notes.filter((note) => note.filePath && workspaceFileKind(note.id) === "markdown").map((note) => note.id);
  const note = getSelectedNote();
  const choices: ShareNotes[] = [];
  let parent = folder ?? "";
  if (!folder && note && ids.includes(note.id)) {
    parent = parentFolderId(note.id) ?? "";
    const editor = document.querySelector<HTMLElement>("[data-active-note] .cm-editor");
    const view = editor && EditorView.findFromDOM(editor);
    const range = view?.state.selection.main;
    if (view && range && !range.empty && view.state.doc.toString() === note.content.replace(/\r\n?/g, "\n")) {
      choices.push({
        scope: "selection",
        folder: parent,
        ids: [note.id],
        selection: { from: range.from, text: view.state.sliceDoc(range.from, range.to) }
      });
    }
    choices.push({ scope: "note", folder: parent, ids: [note.id] });
  }
  if (parent) choices.push({ scope: "folder", folder: parent, ids: ids.filter((id) => id.startsWith(parent + "/")) });
  choices.push({ scope: "workspace", folder: "", ids });
  return choices;
}

function ReviewCard({
  item,
  busy,
  onDecide
}: {
  item: Suggestion;
  busy: boolean;
  onDecide: (p: Suggestion, d: Decision) => void;
}) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const draft = item.original === null;
  const Icon = draft ? FilePlus2 : TextQuote;
  const [expanded, setExpanded] = useState(item.state === "pending");
  return (
    <article data-proposal={item.id} data-state={item.state} className="border-border rounded-lg border">
      <button
        className="hover:bg-muted/50 flex w-full items-center gap-2 rounded-lg p-3 text-left"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon className="text-muted-foreground size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {item.file}
        </span>
        <span className={item.state === "pending" ? "text-primary text-xs" : "text-muted-foreground text-xs"}>
          {t(item.state)}
        </span>
        <ChevronDown className={expanded ? "size-4 rotate-180" : "size-4"} />
      </button>
      {expanded && (
        <div className="space-y-3 px-3 pb-3">
          <p className="text-muted-foreground text-xs leading-relaxed break-words" dir="auto">
            {item.reason}
          </p>
          {!draft && (
            <section className="bg-muted/60 rounded-md p-2.5">
              <h4 className="text-muted-foreground mb-1 text-xs">{t("before")}</h4>
              <pre
                className="max-h-36 overflow-auto font-sans leading-relaxed wrap-anywhere whitespace-pre-wrap select-text"
                dir="auto"
              >
                {item.original}
              </pre>
            </section>
          )}
          <section className="bg-primary/5 rounded-md p-2.5">
            <h4 className="text-primary mb-1 text-xs">{t(draft ? "draft" : "after")}</h4>
            <pre
              className="max-h-44 overflow-auto font-sans leading-relaxed wrap-anywhere whitespace-pre-wrap select-text"
              dir="auto"
            >
              {item.replacement || t("deletePassage")}
            </pre>
          </section>
          {item.citations.length > 0 && (
            <details className="text-muted-foreground text-xs">
              <summary className="cursor-pointer">{t("sources", { count: item.citations.length })}</summary>
              {item.citations.map((s, i) => (
                <blockquote
                  key={i}
                  className="border-border mt-2 border-l-2 pl-2 leading-relaxed wrap-anywhere select-text"
                >
                  <span className="font-medium">{t("source", { file: s.file, line: s.line, version: s.version })}</span>
                  <p className="text-foreground" dir="auto">
                    {s.excerpt}
                  </p>
                </blockquote>
              ))}
            </details>
          )}
          <div className="bg-background sticky bottom-0 flex justify-end gap-2 py-1">
            {item.state === "pending" && (
              <>
                <Button
                  data-decision="reject"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onDecide(item, "reject")}
                >
                  {t("reject")}
                </Button>
                <Button data-decision="accept" size="sm" disabled={busy} onClick={() => onDecide(item, "accept")}>
                  <Check />
                  {t(draft ? "create" : "accept")}
                </Button>
              </>
            )}
            {item.canUndo && (
              <Button
                data-decision="undo"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onDecide(item, "undo")}
              >
                <Undo2 />
                {t(draft ? "undoDraft" : "undo")}
              </Button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function CollaborationDialog({ root, revision }: { root: string; revision: number }) {
  const { t } = useTranslation("editor", { keyPrefix: "collaboration" });
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<ShareNotes[]>([]);
  const [scope, setScope] = useState<NoteScope>("note");
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const [goal, setGoal] = useState("");
  const [copied, setCopied] = useState(false);
  const sequence = useRef(0);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [references, setReferences] = useState(new Set<string>());
  const source = choices.find((c) => c.scope === scope);
  const bulk = scope === "folder" || scope === "workspace";
  const candidates = bulk
    ? []
    : (choices.find((c) => c.scope === "workspace")?.ids.filter((id) => id !== source?.ids[0]) ?? []);
  const chosen =
    source &&
    (bulk
      ? { ...source, ids: source.ids.filter((file) => !excluded.has(file)) }
      : { ...source, references: candidates.filter((id) => references.has(id)) });
  const total = chosen ? chosen.ids.length + (chosen.references?.length ?? 0) : 0;
  const reviewing = !!session?.proposals.length;
  const pending = session?.proposals.filter((p) => p.state === "pending").length ?? 0;
  useEffect(() => {
    useReviewIndicator.setState({ active: !!session, pending });
    return () => useReviewIndicator.setState({ active: false, pending: 0 });
  }, [session, pending]);
  useEffect(() => {
    function show(e: Event) {
      const options = scopeChoices((e as CustomEvent<string>).detail);
      setChoices(options);
      setExcluded(new Set());
      setReferences(new Set());
      setScope(options[0].scope);
      setReady(false);
      setOpen(true);
      setStopping(false);
      setError("");
      setCopied(false);
      toast.dismiss("note-review");
    }
    async function refresh() {
      const request = ++sequence.current;
      const reply = await window.api.collaboration.get();
      if (!reply.ok || request !== sequence.current) return;
      setSession(reply.value);
      if (!reply.value) {
        setGoal("");
        setOpen(false);
        toast.message(t("expired"), { id: "note-review" });
        return;
      }
      if (!open)
        toast.message(t("incoming"), {
          id: "note-review",
          action: { label: t("review"), onClick: () => window.dispatchEvent(new CustomEvent("app:note-collaboration")) }
        });
    }
    window.addEventListener("app:note-collaboration", show);
    const off = window.api.collaboration.onChanged(() => void refresh());
    return () => {
      window.removeEventListener("app:note-collaboration", show);
      off();
    };
  }, [open, t]);
  useEffect(
    () => () => {
      toast.dismiss("note-review");
    },
    []
  );
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  const valid = () => useWorkspaceStore.getState().revision === revision;
  async function run(action: () => Promise<void>, file?: string, save = true) {
    if (busy || !valid()) return;
    const release = beginFileOperation(file ? { workspacePath: root, path: joinWorkspacePath(root, file) } : undefined);
    if (!release) {
      setError(t("busy"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (save) await flushAllDebouncedSaves(useNoteStore.getState);
      if (valid()) await action();
    } catch {
      setError(t(session ? "conflict" : "startError"));
    } finally {
      release();
      setBusy(false);
    }
  }
  async function copy(task: string) {
    const prompt = "$zhiyuan-notes " + t("handoff", { task }) + "\n" + (goal.trim() || t("defaultGoal"));
    try {
      await exportIpc.copyTextToClipboard(prompt);
      setCopied(true);
      setError("");
    } catch {
      setError(t("copyError"));
    }
  }
  function start() {
    if (!chosen || !ready) return;
    void run(async () => {
      const result = unwrapIpcResult(await window.api.collaboration.start(chosen));
      if (!valid()) return;
      setSession(result);
      setChoices([]);
      setExcluded(new Set());
      setReferences(new Set());
      await copy(result.task);
    });
  }
  async function stop() {
    if (!session || busy) return;
    setBusy(true);
    try {
      unwrapIpcResult(await window.api.collaboration.stop(session.task));
      sequence.current++;
      setSession(null);
      setGoal("");
      setStopping(false);
      setOpen(false);
      toast.dismiss("note-review");
    } catch {
      setError(t("busy"));
    } finally {
      setBusy(false);
    }
  }
  function decide(item: Suggestion, decision: Decision) {
    if (!session) return;
    void run(
      async () => {
        const result = unwrapIpcResult(
          await window.api.collaboration.decide({ task: session.task, id: item.id, decision })
        );
        if (!valid()) return;
        sequence.current++;
        setSession(result);
        if (decision === "reject") return;
        const store = useNoteStore.getState();
        if (decision === "undo" && item.original === null) store.handleFileDeletedEvent(item.file);
        else await store.handleFileAddedEvent(item.file, joinWorkspacePath(root, item.file));
      },
      decision === "reject" ? undefined : item.file,
      decision !== "reject"
    );
  }
  const copyButton = session && (
    <Button
      data-copy-task
      size="sm"
      variant={reviewing ? "ghost" : "outline"}
      disabled={busy}
      onClick={() => void copy(session.task)}
    >
      {copied ? <Check /> : <Copy />}
      {t(copied ? "copied" : "copy")}
    </Button>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) setOpen(value);
      }}
    >
      <DialogContent data-collaboration-panel className="flex max-h-[88vh] flex-col gap-4 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpenCheck className="text-primary size-5" />
            {t(session ? "review" : "title")}
            {pending > 0 && (
              <span className="text-muted-foreground text-xs font-normal">{t("pendingCount", { count: pending })}</span>
            )}
          </DialogTitle>
          <DialogDescription className="truncate">
            {session
              ? t("active", {
                  count: session.count,
                  scope: [
                    t(session.scope),
                    session.target,
                    session.referenceCount ? t("readOnlyCount", { count: session.referenceCount }) : ""
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  time: new Date(session.expires).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                })
              : t(ready ? "intro" : "connectIntro")}
          </DialogDescription>
        </DialogHeader>
        {open && !session && <CodexConnectionPanel onReady={setReady} />}
        {!session ? (
          ready && (
            <div className="min-h-0 space-y-4 overflow-y-auto">
              <fieldset className="border-border divide-border divide-y rounded-lg border">
                {choices.map((c) => (
                  <label key={c.scope} className="hover:bg-muted/50 flex cursor-pointer items-center gap-3 px-3 py-2.5">
                    <input
                      type="radio"
                      name="scope"
                      data-scope={c.scope}
                      className="accent-primary"
                      checked={scope === c.scope}
                      onChange={() => setScope(c.scope)}
                    />
                    <span className="shrink-0">{t(c.scope)}</span>
                    <span className="text-muted-foreground flex-1 truncate text-right text-xs" dir="auto">
                      {c.selection?.text ?? (c.scope === "note" ? c.ids[0] : c.folder)}
                    </span>
                    <span className="text-muted-foreground text-xs">{t("count", { count: c.ids.length })}</span>
                  </label>
                ))}
              </fieldset>
              {bulk && source && source.ids.length > 0 && (
                <ScopeList key={scope} ids={source.ids} changes={excluded} onChange={setExcluded} />
              )}

              {!bulk && candidates.length > 0 && (
                <ScopeList key={scope} ids={candidates} changes={references} references onChange={setReferences} />
              )}
              <label className="block space-y-2">
                <span className="font-medium">{t("goal")}</span>
                <textarea
                  data-note-goal
                  className="border-border focus-visible:border-ring bg-background block w-full resize-none rounded-md border p-3 outline-none"
                  rows={3}
                  value={goal}
                  maxLength={3000}
                  placeholder={t("defaultGoal")}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              {chosen && (!total || total > 2000) && (
                <p role="alert" className="text-destructive text-xs">
                  {t(chosen.ids.length ? "large" : source?.ids.length ? "selectOne" : "empty")}
                </p>
              )}
            </div>
          )
        ) : (
          <>
            {!reviewing && (
              <div className="bg-muted/50 flex items-center gap-3 rounded-md p-3">
                <p className="text-muted-foreground flex-1 text-xs leading-relaxed">{t("paste")}</p>
                {copyButton}
              </div>
            )}
            <div className="min-h-0 space-y-3 overflow-y-auto" data-review-list>
              {session.proposals.length === 0 ? (
                <p className="text-muted-foreground py-7 text-center">{t("waiting")}</p>
              ) : (
                session.proposals.map((p) => <ReviewCard key={p.id} item={p} busy={busy} onDecide={decide} />)
              )}
            </div>
          </>
        )}
        {!session && ready && <p className="text-muted-foreground text-xs leading-relaxed">{t("privacy")}</p>}
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
        {stopping && (
          <p role="alert" className="text-muted-foreground text-xs leading-relaxed">
            {t("stopWarning")}
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          {session && !stopping && (
            <Button
              data-stop-task
              variant="ghost"
              size="sm"
              className="text-muted-foreground mr-auto"
              disabled={busy}
              onClick={() => setStopping(true)}
            >
              {t("stop")}
            </Button>
          )}
          {reviewing && !stopping && copyButton}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => (stopping ? setStopping(false) : setOpen(false))}
          >
            {t(session && !stopping ? "hide" : "cancel")}
          </Button>
          {!session && ready && (
            <Button data-start-task size="sm" disabled={busy || !total || total > 2000} onClick={start}>
              {t("start")}
            </Button>
          )}
          {stopping && (
            <Button data-confirm-stop variant="destructive" size="sm" disabled={busy} onClick={() => void stop()}>
              {t("confirmStop")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
