import { createContext, useContext } from "react";
import { FilePlus2 } from "lucide-react";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { knowledgeSource } from "@shared/knowledge";
import type { Model } from "./context";
export const Context = createContext<Model | null>(null);
export function useKnowledge() {
  const data = useContext(Context);
  if (!data) throw new Error("Missing knowledge workspace");
  return data;
}
export function AddKnowledge({ folder, files }: { folder?: string; files?: string[] }) {
  const m = useContext(Context);
  if (!m || (files && !files.some(knowledgeSource)) || (folder && /^Wiki(\/|$)/i.test(folder))) return null;
  return (
    <ContextMenuItem
      data-knowledge-add
      onClick={() => {
        const selected = files ? files.filter(knowledgeSource) : m.candidates.filter((f) => f.startsWith(folder + "/"));
        void m.addFromFiles(selected);
      }}
    >
      <FilePlus2 className="size-4" />
      {m.l("加入知识库", "Add to knowledge base")}
    </ContextMenuItem>
  );
}
