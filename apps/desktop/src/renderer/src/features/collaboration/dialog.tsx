import { RoleDrafts } from "./role-drafts";
import { guardWorkspaceDrafts } from "@/lib/workspace-drafts";
import { MemoryAccess, useLabels } from "./memory-access";
import type { MemoryShare } from "@shared/role-memory";
import { useEffectEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorView } from "@codemirror/view";
import { BookOpenCheck, Check, Copy } from "lucide-react";
import { toast } from "sonner";
import type {
  AccessRequest,
  Decision,
  NoteScope,
  RevisionRequest,
  ReviewSession,
  ShareNotes,
  Suggestion
} from "@shared/collaboration";
import { isMaterial, maxDocuments, maxSessions } from "@shared/collaboration";
import { sample } from "./sample";
import { workspaceFileKind, workspaceFileMode } from "@shared/workspace-files";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useNoteStore, useWorkspaceStore, flushAllDebouncedSaves } from "@/stores";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { joinWorkspacePath, parentFolderId } from "@/lib/workspace-paths";
import { exportIpc } from "@/ipc";
import { CodexConnectionPanel } from "./codex-connection";
import { HistoryAccess, noHistory } from "./history-access";
import { ScopeList } from "./scope-list";
import { ReviewWorkspace } from "./workspace-review";
import { useReviewIndicator } from "./entry";

function scopeChoices(folder?: string): ShareNotes[] {
  const { notes, getSelectedNote } = useNoteStore.getState();
  const ids = notes
    .filter((note) => note.filePath && !/^wiki\//i.test(note.id) && workspaceFileKind(note.id) === "markdown")
    .map((note) => note.id);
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
  if (ids.length) choices.push({ scope: "workspace", folder: "", ids });
  choices.push({
    scope: "project",
    folder: "",
    ids: notes
      .filter((n) => n.filePath && !/^wiki\//i.test(n.id) && workspaceFileMode(n.id) === "edit")
      .map((n) => n.id)
  });
  return choices;
}

export function CollaborationDialog({
  root,
  revision,
  reviewing,
  onReview,
  onBack
}: {
  root: string;
  revision: number;
  reviewing: boolean;
  onReview: () => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation("editor", { keyPrefix: "collaboration" });
  useEffect(
    () =>
      window.api.collaboration.onSample(async (input) => {
        if (useWorkspaceStore.getState().revision !== revision) return;
        return sample(root, input);
      }),
    [root, revision]
  );
  const l = useLabels();
  const [roleDrafts] = useState(() => new RoleDrafts());
  useEffect(
    () =>
      guardWorkspaceDrafts(
        () =>
          !roleDrafts.items.size ||
          window.confirm(
            l(
              "当前窗口有未保存的角色或记忆草稿。离开工作区将丢弃这些草稿，继续吗？",
              "Unsaved role and memory drafts in this window will be discarded. Leave this workspace?"
            )
          )
      ),
    [roleDrafts, l]
  );
  const [memory, setMemory] = useState<MemoryShare>();
  const grantedMemory = memory && (memory.role || memory.entries.length || memory.suggestions) ? memory : undefined;
  const [past, setPast] = useState(noHistory);
  const [available, setAvailable] = useState<string[]>([]);
  const [documents, setDocuments] = useState(new Set<string>());
  const [liveContext, setLiveContext] = useState(false);
  const [open, setOpen] = useState(false);
  const [itemId, setItemId] = useState(0);
  const [reviewRequest, setReviewRequest] = useState(0);
  type Drafts = Record<number, { text: string; batch: string }>;
  const [edits, setEdits] = useState<Record<string, Drafts>>({});
  const [choices, setChoices] = useState<ShareNotes[]>([]);
  const [scope, setScope] = useState<NoteScope>("note");
  const [saveConversation, setSaveConversation] = useState(false);
  const [includeNewFiles, setIncludeNewFiles] = useState(true);
  const [ready, setReady] = useState(false);
  const [sessions, setSessions] = useState<ReviewSession[]>([]);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [approval, setApproval] = useState<AccessRequest>();
  const [readOnly, setReadOnly] = useState(false);
  const [current, setCurrent] = useState("");
  const session = sessions.find((item) => item.task === current) ?? sessions[0] ?? null;
  const drafts = edits[session?.groupId ?? ""] ?? {};
  function setDrafts(update: (prev: Drafts) => Drafts) {
    if (!session) return;
    const id = session.groupId;
    setEdits((prev) => ({ ...prev, [id]: update(prev[id] ?? {}) }));
  }
  const [accessTask, setAccessTask] = useState<string>();
  function focusTask(id: string, access = false) {
    setAccessTask(access ? id : undefined);
    setCurrent(id);
    setItemId(0);
    setStopping(false);
    setError("");
    setCopied(false);
  }
  const [shareKnowledge, setShareKnowledge] = useState<string[]>([]);
  const [libraries, setLibraries] = useState<import("@shared/knowledge").LibraryInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stopTarget, setStopTarget] = useState("");
  const stopping = !!session && session.task === stopTarget;
  function setStopping(value: boolean) {
    setStopTarget(value ? (session?.task ?? "") : "");
  }
  const [goal, setGoal] = useState("");
  const [copied, setCopied] = useState(false);
  const sequence = useRef(0);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [references, setReferences] = useState(new Set<string>());
  if (!reviewing && stopping) setStopping(false);
  const source = choices.find((c) => c.scope === scope);
  const project = scope === "project";
  const bulk = project || scope === "folder" || scope === "workspace";
  const candidates =
    bulk || scope === "materials"
      ? []
      : (choices.find((c) => c.scope === "workspace")?.ids.filter((id) => id !== source?.ids[0]) ?? []);
  const chosen =
    source &&
    (bulk
      ? { ...source, ids: source.ids.filter((file) => !excluded.has(file)) }
      : { ...source, references: candidates.filter((id) => references.has(id)) });
  const total = chosen ? chosen.ids.length + (chosen.references?.length ?? 0) : 0;
  const coveredFiles = new Set([...(chosen?.ids ?? []), ...(chosen?.references ?? []), ...documents]);
  const grantOptions = libraries.map((lib) => ({
    ...lib,
    covered: lib.topics.filter((t) => t.sources.every((f) => lib.files.includes(f) && coveredFiles.has(f))).length
  }));
  const grants = grantOptions.filter((lib) => lib.covered && shareKnowledge.includes(lib.id)).map((lib) => lib.id);
  const shareLive = liveContext && scope !== "selection" && !!(total + documents.size);
  const tooMany = documents.size > maxDocuments;
  const expired = !!approval && !requests.some((r) => r.id === approval.id);
  const full = sessions.length >= maxSessions;
  const memoryOnly = scope === "materials" && !!grantedMemory;
  const canStart =
    !tooMany &&
    (memoryOnly ||
      !!total ||
      (project && includeNewFiles) ||
      (scope === "materials" && documents.size + past.changes.length + past.chats.length > 0));
  const pending =
    requests.length + sessions.reduce((n, x) => n + x.proposals.filter((p) => p.state === "pending").length, 0);
  useEffect(() => {
    useReviewIndicator.setState({
      active: !!session,
      pending,
      ...(reviewing || !session ? { unread: false } : {})
    });
  }, [session, pending, reviewing]);
  useEffect(() => () => useReviewIndicator.setState({ active: false, pending: 0, unread: false }), []);
  useEffect(() => {
    if (reviewing) toast.dismiss("note-review");
  }, [reviewing]);
  function compose(folder?: string, request?: AccessRequest) {
    const options = scopeChoices(folder);
    const { notes, getSelectedNote } = useNoteStore.getState();
    const docs = notes.filter((n) => !!n.filePath && isMaterial(n.id)).map((n) => n.id);
    setShareKnowledge([]);
    setLibraries([]);
    void window.api.collaboration.knowledgeLibraries().then((r) => {
      if (valid() && r.ok)
        setLibraries(
          r.value.map((lib) =>
            lib.builtIn && !i18n.language.startsWith("zh") ? { ...lib, name: "Default library" } : lib
          )
        );
    });
    setMemory(undefined);
    setPast(noHistory);
    setAvailable(docs);
    const file = getSelectedNote()?.id;
    const opened = !folder && file && docs.includes(file) ? file : undefined;
    const direct = request?.role || opened || (request && !["note", "selection"].includes(options[0].scope));
    options.splice(direct ? 0 : options.length, 0, { scope: "materials", folder: "", ids: [] });
    setLiveContext(false);
    setDocuments(new Set(opened && !request ? [opened] : []));
    setChoices(options);
    setScope(options[0].scope);
    setExcluded(new Set());
    setReferences(new Set());
    setSaveConversation(false);
    setReadOnly(!!request);
    setIncludeNewFiles(!request);
    setGoal(request?.goal ?? "");
    setApproval(request);
    setReady(false);
    setOpen(true);
    setStopping(false);
    setError("");
    setCopied(false);
    toast.dismiss("note-review");
  }
  const show = useEffectEvent((e: Event) => {
    if (session) {
      setReviewRequest((v) => v + 1);
      setStopping(false);
      setError("");
      onReview();
    } else compose((e as CustomEvent<string>).detail);
  });
  const refresh = useEffectEvent(async (notify: boolean) => {
    const seq = ++sequence.current;
    const reply = await window.api.collaboration.inbox();
    if (!reply.ok || seq !== sequence.current || useWorkspaceStore.getState().revision !== revision) return;
    const { sessions: next, requests: incoming } = reply.value;
    setSessions(next);
    setRequests(incoming);
    setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => next.some((s) => s.groupId === id))));
    for (const s of next)
      for (const item of s.proposals) {
        if (
          item.kind === "create" &&
          item.state === "accepted" &&
          !useNoteStore.getState().notes.some((n) => n.id === item.file)
        )
          void useNoteStore.getState().handleFileAddedEvent(item.file, joinWorkspacePath(root, item.file));
      }
    const added = incoming.some((q) => !requests.some((r) => r.id === q.id));
    const changed = next.find((s) => {
      const before = sessions.find((x) => x.task === s.task);
      return (
        before &&
        (before.proposals.length < s.proposals.length ||
          (s.tracking && s.tracking !== "watching" && s.tracking !== before.tracking))
      );
    });
    if (!reviewing && notify && (added || changed)) {
      useReviewIndicator.setState({ unread: true });
      toast.message(
        t(
          added
            ? "accessPending"
            : changed?.tracking && changed.scope === "project"
              ? "tracking." + changed.tracking
              : "incoming"
        ),
        {
          id: "note-review",
          action: {
            label: t("review"),
            onClick: () => {
              if (changed && !added) focusTask(changed.task);
              onReview();
            }
          }
        }
      );
    }
  });
  useEffect(() => {
    const counter = sequence;
    const listener = (event: Event) => show(event);
    window.addEventListener("app:note-collaboration", listener);
    const off = window.api.collaboration.onChanged(() => void refresh(true));
    void refresh(false);
    return () => {
      counter.current++;
      off();
      window.removeEventListener("app:note-collaboration", listener);
    };
  }, [root, revision]);
  async function deny(request: AccessRequest) {
    const reply = await window.api.collaboration.deny(request.id);
    if (!reply.ok) toast.error(t("expired"));
  }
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
      setError(t(open ? "startError" : "conflict"));
    } finally {
      release();
      setBusy(false);
    }
  }
  async function copy(task: string, goal: string, project: boolean) {
    const prompt =
      "$zhiyuan-notes " + t("handoff", { task }) + "\n" + t(project ? "projectDelivery" : "delivery") + "\n\n" + goal;
    try {
      await exportIpc.copyTextToClipboard(prompt);
      setCopied(true);
      setError("");
    } catch {
      setError(t("copyError"));
    }
  }
  function chooseMemory(next?: MemoryShare) {
    if (!!next !== !!memory || next?.role?.id !== memory?.role?.id) {
      // Choosing a role must never silently include the open note or files
      // previously selected for a different role.
      setScope("materials");
      setShareKnowledge([]);
      setPast(noHistory);
      setDocuments(new Set());
      setReferences(new Set());
      setExcluded(new Set());
      setLiveContext(false);
      setReadOnly(true);
      setIncludeNewFiles(false);
      setSaveConversation(false);
    }
    setMemory(next);
  }
  function start() {
    if (!chosen || !ready) return;
    void run(async () => {
      const result = unwrapIpcResult(
        await window.api.collaboration.start({
          ...chosen,
          requestId: approval?.id,
          memory: grantedMemory,
          readOnly: memoryOnly || (!project && readOnly),
          documents: [...documents],
          historyIds: past.changes.map((x) => x.id),
          discussionIds: past.chats.map((x) => x.groupId),
          historyText: past.full,
          knowledge: grants.length && !project && scope !== "selection" ? grants : undefined,
          liveContext: shareLive,
          goal,
          saveConversation,
          includeNewFiles: project && includeNewFiles
        })
      );
      if (!valid()) return;
      setSessions((prev) => [...prev.filter((s) => s.task !== result.task), result]);
      focusTask(result.task);
      setOpen(false);
      onReview();
      setChoices([]);
      setExcluded(new Set());
      setReferences(new Set());
      if (!approval) await copy(result.task, goal, project);
    });
  }
  async function stop() {
    if (!session || busy) return;
    setBusy(true);
    try {
      unwrapIpcResult(await window.api.collaboration.stop(session.task));
      setSessions((prev) => prev.filter((s) => s.task !== session.task));
      setCurrent("");
      setItemId(0);
      setStopping(false);
      setOpen(false);
      toast.dismiss("note-review");
    } catch {
      setError(t("busy"));
    } finally {
      setBusy(false);
    }
  }
  function decide(item: Suggestion, decision: Decision, replacement?: string, batch?: number[]) {
    if (!session) return;
    void run(
      async () => {
        const result = unwrapIpcResult(
          await window.api.collaboration.decide({ task: session.task, id: item.id, decision, replacement, batch })
        );
        if (!valid()) return;
        setSessions((prev) => prev.map((s) => (s.task === result.task ? result : s)));
        setDrafts((prev) =>
          Object.fromEntries(Object.entries(prev).filter(([id]) => !(batch ?? [item.id]).includes(Number(id))))
        );
        if (decision === "reject") return;
        const store = useNoteStore.getState();
        if (decision === "undo" && item.original === null) store.handleFileDeletedEvent(item.file);
        else await store.handleFileAddedEvent(item.file, joinWorkspacePath(root, item.file));
      },
      decision === "reject" ? undefined : item.file,
      decision !== "reject"
    );
  }
  const copyButton = session && !session.requestCode && !session.claimed && (
    <Button
      data-copy-task
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={() => void copy(session.task, session.goal ?? "", session.scope === "project")}
    >
      {copied ? <Check /> : <Copy />}
      {t(copied ? "copied" : "copy")}
    </Button>
  );

  function restore(request: RevisionRequest, file: string, done: () => void) {
    void run(async () => {
      const result = unwrapIpcResult(await window.api.collaboration.restore(request));
      if (!valid()) return;
      if (result.removed) useNoteStore.getState().handleFileDeletedEvent(result.file);
      else await useNoteStore.getState().handleFileAddedEvent(result.file, joinWorkspacePath(root, result.file));
      done();
    }, file);
  }
  return (
    <>
      <ReviewWorkspace
        roleDrafts={roleDrafts}
        key={revision + ":" + (session?.groupId ?? "") + ":" + reviewRequest}
        root={root}
        showReview={onReview}
        visible={reviewing}
        composing={open}
        session={session}
        description={session?.goal ?? ""}
        sessions={sessions}
        switchSession={focusTask}
        accessTask={accessTask}
        clearAccess={() => setAccessTask(undefined)}
        requests={requests}
        approve={(req) => compose(undefined, req)}
        deny={(req) => void deny(req)}
        itemId={itemId}
        select={(id) => {
          setItemId(id);
          setStopping(false);
          setError("");
        }}
        drafts={drafts}
        updateDraft={(id, text, batch) =>
          setDrafts((prev) => {
            const next = { ...prev };
            if (text === undefined) delete next[id];
            else next[id] = { text, batch };
            return next;
          })
        }
        restore={restore}
        busy={busy}
        error={open ? "" : error}
        decide={decide}
        onBack={onBack}
        onNew={() => compose()}
        taskActions={
          stopping ? (
            <>
              <p className="text-muted-foreground text-xs">{t("stopWarning")}</p>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStopping(false)}>
                {t("cancel")}
              </Button>
              <Button data-confirm-stop variant="destructive" size="sm" disabled={busy} onClick={() => void stop()}>
                {t("confirmStop")}
              </Button>
            </>
          ) : (
            <>
              {copyButton}
              <Button data-stop-task size="sm" variant="ghost" disabled={busy} onClick={() => setStopping(true)}>
                {t("stop")}
              </Button>
            </>
          )
        }
      />
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent
          data-collaboration-panel
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-y-auto p-5 sm:max-w-[40rem]"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpenCheck className="text-primary size-5" />
              {approval ? t("accessTitle", { code: approval.id.slice(0, 6) }) : t("title")}
            </DialogTitle>
            <DialogDescription>
              {t(ready ? (project ? "projectIntro" : "accessFiles") : "connectIntro")}
            </DialogDescription>
          </DialogHeader>
          {open && <CodexConnectionPanel onReady={setReady} />}
          {ready && (
            <div data-collaboration-options className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
              <label className="block space-y-1.5">
                <span className="block font-medium">{t("goal")}</span>
                <textarea
                  readOnly={!!approval}
                  data-note-goal
                  className="border-border focus-visible:border-ring bg-background block field-sizing-content max-h-28 min-h-16 w-full resize-none rounded-md border p-2.5 outline-none"
                  rows={2}
                  value={goal}
                  maxLength={3000}
                  placeholder={t("defaultGoal")}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              {approval && (
                <p dir="auto" className="text-muted-foreground text-xs wrap-anywhere">
                  {root}
                </p>
              )}
              {approval?.identified && (
                <MemoryAccess key={approval.id} root={root} request={approval} value={memory} change={chooseMemory} />
              )}
              <fieldset className="border-border divide-border divide-y overflow-hidden rounded-lg border">
                {choices.map((c) => (
                  <label
                    key={c.scope}
                    className="hover:bg-muted/50 has-checked:bg-primary/5 flex cursor-pointer items-center gap-2.5 px-3 py-2"
                  >
                    <input
                      type="radio"
                      name="scope"
                      data-scope={c.scope}
                      className="accent-primary"
                      checked={scope === c.scope}
                      onChange={() => {
                        if (c.scope !== scope) setShareKnowledge([]);
                        setScope(c.scope);
                        setLiveContext(false);
                        setExcluded(new Set());
                      }}
                    />
                    <span className="shrink-0 font-medium">{t(c.scope)}</span>
                    <span className="text-muted-foreground flex-1 truncate text-right text-xs" dir="auto">
                      {c.selection?.text ?? (c.scope === "note" ? c.ids[0] : c.folder)}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {c.scope !== "materials" &&
                        t(c.scope === "project" ? "changes" : "count", { count: c.ids.length })}
                    </span>
                  </label>
                ))}
              </fieldset>
              {bulk && source && source.ids.length > 0 && (
                <ScopeList key={scope} project={project} ids={source.ids} changes={excluded} onChange={setExcluded} />
              )}

              {!bulk && candidates.length > 0 && (
                <ScopeList key={scope} ids={candidates} changes={references} references onChange={setReferences} />
              )}
              {available.length > 0 && (
                <ScopeList documents references ids={available} changes={documents} onChange={setDocuments} />
              )}
              {!project &&
                scope !== "selection" &&
                !!(total + documents.size) &&
                grantOptions.some((v) => v.topics.length > 0) && (
                  <fieldset className="min-w-0 space-y-1.5">
                    <legend className="text-sm font-medium">
                      {i18n.language.startsWith("zh") ? "授权知识库" : "Share libraries"}
                    </legend>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {i18n.language.startsWith("zh")
                        ? "仅共享勾选库中来源已全部授权、内容仍为最新的主题。"
                        : "Only reviewed, current topics with every source authorized are shared."}
                    </p>
                    <div className="max-h-36 overflow-auto">
                      {grantOptions.map((lib) => (
                        <label
                          key={lib.id}
                          className="flex cursor-pointer items-center gap-2 py-1 text-sm has-disabled:opacity-60"
                        >
                          <input
                            type="checkbox"
                            className="accent-primary"
                            data-share-knowledge={lib.id}
                            disabled={!lib.covered}
                            checked={grants.includes(lib.id)}
                            onChange={(e) =>
                              setShareKnowledge(
                                e.target.checked ? [...grants, lib.id] : grants.filter((id) => id !== lib.id)
                              )
                            }
                          />
                          <span className="min-w-0 flex-1 wrap-anywhere">{lib.name}</span>
                          <span className="text-muted-foreground text-xs">
                            {lib.covered}/{lib.topics.length}{" "}
                            {i18n.language.startsWith("zh") ? "来源已选齐" : "covered"}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              <HistoryAccess selection={past} onChange={setPast} />
              {scope !== "selection" && !!(total + documents.size) && (
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-share-live
                    className="accent-primary mt-1"
                    checked={liveContext}
                    onChange={(e) => setLiveContext(e.target.checked)}
                  />
                  <span>
                    {t("shareLive")}
                    <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">{t("liveDetail")}</span>
                  </span>
                </label>
              )}
              {!project && (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    data-share-readonly
                    disabled={memoryOnly}
                    checked={memoryOnly || readOnly}
                    onChange={(e) => setReadOnly(e.target.checked)}
                  />
                  {t("readOnlyAccess")}
                </label>
              )}
              {project && (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-include-new
                    className="accent-primary"
                    checked={includeNewFiles}
                    onChange={(e) => setIncludeNewFiles(e.target.checked)}
                  />
                  {t("includeNew")}
                </label>
              )}
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-primary mt-1"
                  data-save-conversation
                  checked={saveConversation}
                  onChange={(e) => setSaveConversation(e.target.checked)}
                />
                <span>
                  {t("saveConversation")}
                  <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                    {t("snapshotNotice")}
                  </span>
                </span>
              </label>
            </div>
          )}
          {ready && (
            <p className="border-divider text-muted-foreground shrink-0 border-t pt-2.5 text-xs leading-relaxed">
              {approval && t("grantPrivacy")}{" "}
              {memoryOnly
                ? l(
                    "记忆只读，建议需你确认。结束后不再提供，已经发出的内容无法撤回。",
                    "Memories are read-only. You review suggestions. Ending access stops future reads but cannot retract delivered content."
                  )
                : grantedMemory && !project
                  ? l(
                      "纯文字回答只在本次协作中显示。写入文件的内容和变更记录会随工作区保存。",
                      "Text replies stay in this session. File edits and their history are saved with the workspace."
                    )
                  : t(project ? "projectPrivacy" : approval ? "requestPrivacy" : "privacy")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <div className="flex shrink-0 items-center justify-end gap-2">
            {ready &&
              chosen &&
              (!canStart || total > 2000 || full || expired ? (
                <p role="alert" className="text-destructive mr-auto text-xs">
                  {expired
                    ? t("grantExpired")
                    : full
                      ? t("accessLimit", { count: maxSessions })
                      : tooMany
                        ? t("tooManyDocuments", { count: maxDocuments })
                        : scope === "materials"
                          ? approval?.identified
                            ? l("请选择角色、记忆或参考资料。", "Select a role, memory or reference.")
                            : t("pickMaterial")
                          : t(chosen.ids.length ? "large" : project || source?.ids.length ? "selectOne" : "empty")}
                </p>
              ) : (
                <span
                  data-scope-summary
                  role="status"
                  className="text-muted-foreground mr-auto text-xs leading-5 wrap-anywhere"
                >
                  {[
                    bulk
                      ? chosen.ids.length
                        ? t(project ? "selectedFiles" : "selectedNotes", { count: chosen.ids.length })
                        : null
                      : t(scope),
                    chosen.references?.length ? t("readOnlyCount", { count: chosen.references.length }) : null,
                    documents.size ? t("documentCount", { count: documents.size }) : null,
                    past.changes.length ? t("historyCount", { count: past.changes.length }) : null,
                    past.full ? t("fullBadge") : null,
                    past.chats.length ? t("chatCount", { count: past.chats.length }) : null,
                    grantedMemory?.role && l("角色设定", "Role profile"),
                    grantedMemory && l("记忆 ", "Memories ") + grantedMemory.entries.length,
                    grantedMemory?.suggestions && l("可提建议", "Suggestions allowed"),
                    shareLive && t("liveBadge"),
                    project && includeNewFiles && t("includingNew"),
                    saveConversation && t("savingChat")
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ))}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            {ready && (
              <Button
                data-start-task
                size="sm"
                disabled={busy || !canStart || total > 2000 || full || expired}
                onClick={start}
              >
                {t(approval ? "allowAccess" : "start")}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
