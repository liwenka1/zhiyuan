import { Context } from "./navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNoteStore, useWorkspaceStore, flushAllDebouncedSaves } from "@/stores";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { joinWorkspacePath } from "@/lib/workspace-paths";
import { knowledgeSource, type KnowledgeAction, type KnowledgeView } from "@shared/knowledge";

type Tab = "topics" | "sources" | "care";
type FormPage = { kind: "form"; question: boolean; files: string[]; update?: string; prompt?: string; split?: boolean };
export type Management =
  | { action: "create" | "rename" | "delete"; id: string }
  | { action: "remove" | "forget"; id: string; file: string };
export type Page =
  | { kind: "start" }
  | { kind: "target"; files: string[] }
  | { kind: "pick"; resume?: FormPage }
  | { kind: "draft"; id: string }
  | { kind: "topic" | "source"; file: string; loc?: string }
  | FormPage;
export const nameOf = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");
const empty: KnowledgeView = { library: "", libraries: [], sources: [], topics: [], drafts: [] };
function useModel(root: string, open: (file: string) => boolean | void, active: boolean, enter: () => void) {
  const { i18n } = useTranslation();
  const l = (zh: string, en: string) => (i18n.language.startsWith("zh") ? zh : en);
  const selected = useRef("");
  const [all, setAll] = useState(false);
  const switching = useRef(false);
  const pendingReload = useRef(false);
  const [tick, refresh] = useState(0);
  const [savedState, setState] = useState(empty);
  const state = useMemo(
    () => ({
      ...savedState,
      libraries: savedState.libraries.map((lib) =>
        lib.builtIn ? { ...lib, name: i18n.language.startsWith("zh") ? "默认知识库" : "Default library" } : lib
      )
    }),
    [savedState, i18n.language]
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const activeReads = useRef(0);
  const [page, setPage] = useState<Page>({ kind: "start" });
  const [management, setManagement] = useState<Management>();
  const [tab, setTab] = useState<Tab>("topics");
  const [query, setQuery] = useState("");
  const request = useRef(0);
  const [origin, setOrigin] = useState<Page>();
  const readerPosition = useRef(0);
  const edits = useRef(new Map<string, string>());
  const revision = useWorkspaceStore((s) => s.revision);
  const notes = useNoteStore((s) => s.notes);
  const same = () => useWorkspaceStore.getState().revision === revision;
  const candidates = notes.filter((n) => n.filePath && !n.unavailable && knowledgeSource(n.id)).map((n) => n.id);
  function show(next: Page, back?: Page) {
    setOrigin(back);
    setPage(next);
  }
  function inspectSource(file: string, loc?: string) {
    readerPosition.current = document.querySelector("[data-kb-preview], [data-kb-topic]")?.scrollTop ?? 0;
    show({ kind: "source", file, loc }, page);
  }
  function back() {
    const previous = origin;
    show(previous ?? { kind: "start" });
    if (previous?.kind === "draft" || previous?.kind === "topic") {
      requestAnimationFrame(() => {
        const host = document.querySelector("[data-kb-preview], [data-kb-topic]");
        if (host && same()) host.scrollTop = readerPosition.current;
      });
    }
  }
  function form(question = false, files?: string[], update?: string, prompt?: string) {
    const choices = files ?? state.sources.filter((s) => s.version && s.state !== "current").map((s) => s.file);
    show({ kind: "form", question, files: choices, update, prompt });
  }
  async function send(action: KnowledgeAction, appliedFile?: string, library = state.library) {
    if (!same() || switching.current) return;
    const switchScope = action.type === "list" && library !== selected.current;
    if (action.type !== "list" || switchScope) switching.current = true;
    const id = ++request.current;
    const mutate = action.type !== "list";
    const loading = action.type === "list" || action.type === "add";
    if (loading) activeReads.current++;
    const delay = loading ? setTimeout(() => setIndexing(true), 400) : undefined;
    let release: (() => void) | null = null;
    if (mutate || switchScope) {
      setError("");
      setBusy(true);
    }
    try {
      if (action.type === "apply" || action.type === "start") {
        if (appliedFile) {
          release = beginFileOperation({ workspacePath: root, path: joinWorkspacePath(root, appliedFile) });
          if (!release) throw new Error();
        }
        await flushAllDebouncedSaves(useNoteStore.getState);
        if (!same()) return;
      }
      const result = await window.api.collaboration.knowledge({ ...action, library });
      if (!same()) return;
      if (!result.ok) {
        if (id === request.current || mutate) setError(result.error.message);
        return;
      }
      if (action.type === "apply" || action.type === "reject") edits.current.delete(action.id);
      if (appliedFile)
        await useNoteStore.getState().handleFileAddedEvent(appliedFile, joinWorkspacePath(root, appliedFile));
      if (id === request.current) {
        // A management action on a different row returns that library's view.
        // Refresh the directory without adopting its selection, query or page.
        if ((action.type === "rename" || action.type === "delete") && selected.current !== library) {
          setState((current) => ({ ...current, libraries: result.value.libraries }));
          return result.value;
        }
        if (selected.current && selected.current !== result.value.library) {
          setPage({ kind: "start" });
          setOrigin(undefined);
        }
        selected.current = result.value.library;
        setState(result.value);
        setError("");
      }
      return id === request.current ? result.value : undefined;
    } catch {
      if (same()) setError("Read failed");
      return;
    } finally {
      release?.();
      clearTimeout(delay);
      if (loading && --activeReads.current === 0) setIndexing(false);
      if (mutate || switchScope) {
        setBusy(false);
        switching.current = false;
        if (pendingReload.current) {
          pendingReload.current = false;
          refresh((n) => n + 1);
        }
      }
    }
  }
  const reload = useEffectEvent(() => {
    if (switching.current) pendingReload.current = true;
    else void send({ type: "list" }, undefined, selected.current);
  });
  useEffect(() => {
    if (active) reload();
  }, [active, tick]);
  // Entering the view already refreshes the catalog. Only debounce subsequent file changes.
  const previousNotes = useRef(notes);
  useEffect(() => {
    const changed = previousNotes.current !== notes;
    previousNotes.current = notes;
    if (!active || !changed) return;
    const timer = setTimeout(() => reload(), 240);
    return () => clearTimeout(timer);
  }, [notes, active]);
  const watching = active || state.libraries.some((lib) => lib.running);
  useEffect(() => {
    if (!watching) return;
    const off = window.api.collaboration.onKnowledgeChanged(() => {
      if (useWorkspaceStore.getState().revision === revision) reload();
    });
    return () => {
      off();
    };
  }, [revision, watching]);

  async function choose(id: string, next: Page = { kind: "start" }, fromResults = false) {
    const value = await send({ type: "list" }, undefined, id);
    if (!value) return;
    if (!fromResults) {
      setAll(id === "all");
      setTab("topics");
      setQuery("");
    }
    show(value.library === id ? next : { kind: "start" });
  }
  async function manage(target: Management, name: string) {
    const { action, id } = target;
    if ("file" in target && id !== state.library) return;
    const command: KnowledgeAction =
      "file" in target
        ? target.action === "remove"
          ? { type: "remove", files: [target.file] }
          : { type: "forget", file: target.file }
        : target.action === "delete"
          ? { type: "delete" }
          : { type: target.action, name };
    const value = await send(command, undefined, id);
    if (!value) return;
    setManagement(undefined);
    if (action === "create" || (action === "delete" && id === state.library)) {
      setAll(false);
      setTab("topics");
      setQuery("");
      show({ kind: "start" });
    } else if (
      "file" in target &&
      "file" in page &&
      page.file === target.file &&
      page.kind === (action === "remove" ? "source" : "topic")
    ) {
      show({ kind: "start" });
    }
  }
  async function addFromFiles(files: string[]) {
    // Defer the mode switch until we have a scope. Its initial refresh must
    // never race the lookup and silently swallow a file's context-menu action.
    const value = await send({ type: "list" }, undefined, selected.current);
    if (!same()) return;
    enter();
    if (!value) return;
    if (value.libraries.length > 1) show({ kind: "target", files });
    else if (files.length) pick(files, undefined, value.library);
    else show({ kind: "pick" });
  }
  function pick(files: string[], resume?: FormPage, library = state.library) {
    setAll(false);
    setTab("sources");
    setQuery("");
    void send({ type: "add", files }, undefined, library).then((next) => {
      if (!next || !same()) return;
      const chosen = files.filter((f) => next.sources.some((s) => s.file === f && s.version));
      setOrigin(undefined);
      setPage(
        resume
          ? { ...resume, files: [...new Set([...resume.files, ...chosen])] }
          : { kind: "form", question: false, files: chosen }
      );
    });
  }
  function reveal(file: string) {
    open(file);
  }
  return {
    active,
    all,
    choose,
    manage,
    management,
    setManagement,
    addFromFiles,
    library: state.libraries.find((lib) => lib.id === state.library),
    page,
    show,
    origin,
    back,
    inspectSource,
    tab,
    setTab,
    query,
    setQuery,
    form,
    pick,
    l,
    send,
    busy,
    indexing,
    error,
    setError,
    state,
    candidates,
    notes,
    reveal,
    edits
  };
}
export type Model = ReturnType<typeof useModel>;
export function KnowledgeWorkspace({
  root,
  open,
  active,
  enter,
  children
}: {
  root: string;
  open: (file: string) => boolean | void;
  active: boolean;
  enter: () => void;
  children: ReactNode;
}) {
  const model = useModel(root, open, active, enter);
  return <Context.Provider value={model}>{children}</Context.Provider>;
}
