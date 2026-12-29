import { createContext, useContext } from "react";
import { BookOpen, BookPlus, LoaderCircle } from "lucide-react";
import { ListRow } from "@/components/app/list-row";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { knowledgeSource } from "@shared/knowledge";
import type { Model } from "./context";
export const Context = createContext<Model | null>(null);
export function useKnowledgeActive() {
  return useContext(Context)?.active ?? false;
}
export function useKnowledge() {
  const data = useContext(Context);
  if (!data) throw new Error("Missing knowledge workspace");
  return data;
}
export function KnowledgeEntry() {
  const m = useContext(Context);
  if (!m) return null;
  const { active, state, l } = m;
  return (
    <ListRow
      data-knowledge-entry
      selected={active}
      muted={!active}
      aria-current={active || undefined}
      className="hover:bg-row-hover h-9 gap-1.5 pr-2 pl-[22px]"
      leading={<BookOpen className={active ? "text-primary size-4" : "size-4"} />}
      label={l("知识库", "Knowledge")}
      trailing={
        state.running ? (
          <LoaderCircle className="text-primary size-3.5 animate-spin" />
        ) : state.drafts.length ? (
          <span className="text-primary text-xs">{state.drafts.length}</span>
        ) : null
      }
      onClick={() => {
        m.setActive(true);
        void m.send({ type: "list" });
      }}
    />
  );
}
export function AddKnowledge({ folder, files }: { folder?: string; files?: string[] }) {
  const m = useContext(Context);
  if (!m || (files && !files.some(knowledgeSource)) || (folder && /^Wiki(\/|$)/i.test(folder))) return null;
  return (
    <ContextMenuItem
      data-knowledge-add
      onClick={() => {
        const selected = files ? files.filter(knowledgeSource) : m.candidates.filter((f) => f.startsWith(folder + "/"));
        if (selected.length) m.pick(selected);
        else m.show({ kind: "pick" });
      }}
    >
      <BookPlus className="size-4" />
      {m.l("加入知识库", "Add to knowledge base")}
    </ContextMenuItem>
  );
}
