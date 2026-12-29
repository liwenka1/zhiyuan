import { Context } from "./navigation";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNoteStore, useWorkspaceStore, flushAllDebouncedSaves } from "@/stores";
import { beginFileOperation } from "@/stores/note-store/operation-guard";
import { joinWorkspacePath } from "@/lib/workspace-paths";
import { knowledgeSource, type KnowledgeAction, type KnowledgeState } from "@shared/knowledge";

type Tab = "topics" | "sources" | "care";
type FormPage = { kind: "form"; question: boolean; files: string[]; update?: string; prompt?: string; split?: boolean };
export type Page =
  | { kind: "start" }
  | { kind: "pick"; resume?: FormPage }
  | { kind: "draft"; id: string }
  | { kind: "topic" | "source"; file: string; loc?: string }
  | FormPage;
export const nameOf = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");
const empty: KnowledgeState = { sources: [], topics: [], drafts: [] };
function useModel(root: string, open: (file: string) => boolean | void) {
  const { i18n } = useTranslation();
  const l = (zh: string, en: string) => (i18n.language.startsWith("zh") ? zh : en);
  const [active, setActive] = useState(false);
  const [state, setState] = useState(empty);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const activeReads = useRef(0);
  const [page, setPage] = useState<Page>({ kind: "start" });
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
    setActive(true);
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
  async function send(action: KnowledgeAction, appliedFile?: string) {
    if (!same()) return;
    const id = ++request.current;
    const mutate = action.type !== "list";
    const loading = action.type === "list" || action.type === "add";
    if (loading) activeReads.current++;
    const delay = loading ? setTimeout(() => setIndexing(true), 400) : undefined;
    let release: (() => void) | null = null;
    if (mutate) {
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
      const result = await window.api.collaboration.knowledge(action);
      if (!same()) return;
      if (!result.ok) {
        if (id === request.current || mutate) setError(result.error.message);
        return;
      }
      if (action.type === "apply" || action.type === "reject") edits.current.delete(action.id);
      if (appliedFile)
        await useNoteStore.getState().handleFileAddedEvent(appliedFile, joinWorkspacePath(root, appliedFile));
      if (id === request.current) {
        setState(result.value);
        setError("");
      }
      return result.value;
    } catch {
      if (same()) setError("Read failed");
      return;
    } finally {
      release?.();
      clearTimeout(delay);
      if (loading && --activeReads.current === 0) setIndexing(false);
      if (mutate) setBusy(false);
    }
  }
  const reload = useEffectEvent(() => void send({ type: "list" }));
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => reload(), 200);
    return () => clearTimeout(timer);
  }, [active, notes]);
  const watching = active || !!state.running;
  useEffect(() => {
    if (!watching) return;
    const close = () => setActive(false);
    window.addEventListener("app:open-workspace-file", close);
    const off = window.api.collaboration.onKnowledgeChanged(() => {
      if (useWorkspaceStore.getState().revision === revision) reload();
    });
    return () => {
      window.removeEventListener("app:open-workspace-file", close);
      off();
    };
  }, [revision, watching]);
  function pick(files: string[], resume?: FormPage) {
    setActive(true);
    setTab("sources");
    setQuery("");
    void send({ type: "add", files }).then((next) => {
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
    if (open(file) !== false) setActive(false);
  }
  return {
    active,
    setActive,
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
  children
}: {
  root: string;
  open: (file: string) => boolean | void;
  children: (active: boolean, hide: () => void) => ReactNode;
}) {
  const model = useModel(root, open);
  return <Context.Provider value={model}>{children(model.active, () => model.setActive(false))}</Context.Provider>;
}
