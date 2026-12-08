import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "@/components/ui/context-menu";
import type { ExportFormat } from "../hooks";

type NoteExportAction = ExportFormat | "copyToWechat" | "copyFullText";

const menuLabels = {
  html: "contextMenu.exportAsHTML",
  pdf: "contextMenu.exportAsPDF",
  "pdf-pages": "contextMenu.exportAsPDFPages",
  image: "contextMenu.exportAsImage",
  "image-pages": "contextMenu.exportAsImagePages",
  copyToWechat: "contextMenu.copyToWechat",
  copyFullText: "contextMenu.copyFullText"
} satisfies Record<NoteExportAction, string>;
const menuActions = Object.keys(menuLabels) as NoteExportAction[];

export interface NoteExportActions {
  run: (noteId: string, action: NoteExportAction) => Promise<void>;
  isCopyingFullText: boolean;
}

export function NoteExportMenu({ noteId, actions }: { noteId: string; actions?: NoteExportActions }) {
  const { t } = useTranslation("note");

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!actions} className="gap-2">
        <Download className="size-4" />
        <span>{t("contextMenu.export")}</span>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {menuActions.map((action) => {
          const copying = action === "copyFullText" && actions?.isCopyingFullText;
          return (
            <ContextMenuItem key={action} disabled={copying} onClick={() => actions?.run(noteId, action)}>
              {t(copying ? "contextMenu.copyingFullText" : menuLabels[action])}
            </ContextMenuItem>
          );
        })}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
