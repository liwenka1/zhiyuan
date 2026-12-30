import { FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { shellIpc } from "@/ipc";
import { exportIpc } from "@/ipc/export";
import i18n from "@/lib/i18n";
import { openWorkspaceFile } from "@/lib/open-workspace-file";
import { joinWorkspacePath, parentFolderId } from "@/lib/workspace-paths";
import { useFolderStore, useNoteStore, useWorkspaceStore } from "@/stores";
import { isEditingBlocked } from "@/stores/note-store/operation-guard";
import { FileLocationItems } from "./file-menu-items";

export async function copyItem(text: string | Promise<string>, path = false) {
  try {
    await exportIpc.copyTextToClipboard(await text);
    toast.success(i18n.t(path ? "note:pathCopied.single" : "editor:itemMenu.copied"));
  } catch {
    toast.error(i18n.t(path ? "note:errors.copyPathFailed" : "editor:itemMenu.copyFailed"));
  }
}

/** Resolve a historical path against the live workspace only when its menu is open. */
export function WorkspaceFileItems({ file, onOpened }: { file: string; onOpened: () => void }) {
  const { t } = useTranslation("editor");
  const root = useWorkspaceStore((s) => s.workspacePath);
  const present = useNoteStore((s) => s.notes.some((n) => n.id === file));
  const absolute = root && joinWorkspacePath(root, file);
  function open() {
    if (isEditingBlocked() || useWorkspaceStore.getState().isLoading) return;
    if (
      !openWorkspaceFile(file, () => {
        useFolderStore.getState().revealFolder(parentFolderId(file), false);
        onOpened();
      })
    )
      toast.error(t("errors.openLocalFileFailed"));
  }
  return (
    <>
      <ContextMenuItem data-menu-open-file disabled={!present} onClick={open}>
        <FileText />
        {t("itemMenu.open")}
      </ContextMenuItem>
      <FileLocationItems
        file={file}
        onShowNoteInExplorer={
          present && absolute
            ? () =>
                void shellIpc
                  .showItemInFolder(absolute)
                  .catch(() => toast.error(i18n.t("note:errors.showInExplorerFailed")))
            : undefined
        }
        onCopyNoteRelativePath={() => void copyItem(file, true)}
        onCopyNoteAbsolutePath={absolute ? () => void copyItem(absolute, true) : undefined}
      />
    </>
  );
}
