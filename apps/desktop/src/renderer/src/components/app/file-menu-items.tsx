import { canShareFile } from "@/features/collaboration/scope-plan";
import { openFileCollaboration } from "@/features/collaboration/entry";
import {
  MessageSquarePlus,
  Copy,
  ExternalLink,
  FolderOpen,
  Github,
  HardDrive,
  ListTree,
  Pencil,
  Pin,
  PinOff,
  Trash2
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { isAttachment, isReadOnlyFile } from "@shared/workspace-files";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { NoteExportMenu, type NoteExportActions } from "@/features/export/components/note-export-menu";
import { chooseApplication, openInDefaultApp } from "@/lib/open-workspace-file";
import type { Note } from "@/types";

type FileSummary = Pick<Note, "id" | "title" | "filePath" | "updatedAt" | "isPinned">;
type FileAction = (file: FileSummary) => void;

export interface FileMenuActions {
  onShowNoteInExplorer?: FileAction;
  onCopyNoteRelativePath?: FileAction;
  onCopyNoteAbsolutePath?: FileAction;
  onRenameNote?: FileAction;
  onDuplicateNote?: FileAction;
  onDeleteNote?: FileAction;
  onTogglePinNote?: FileAction;
  exportActions?: NoteExportActions;
  onPushToGitHub?: FileAction;
}

export function CollaborateFiles({ ids }: { ids: string[] }) {
  const { i18n } = useTranslation();
  const supported = ids.filter(canShareFile).length;
  if (!supported) return null;
  return (
    <ContextMenuItem data-collaborate-files onClick={() => openFileCollaboration(ids)}>
      <MessageSquarePlus />
      {i18n.language.startsWith("zh")
        ? supported === ids.length
          ? "用所选资料发起协作…"
          : "用 " + supported + " 份可用资料发起协作…"
        : supported === ids.length
          ? "Collaborate with selection…"
          : "Collaborate with " + supported + " supported files…"}
    </ContextMenuItem>
  );
}

/** Single-file commands shared by the list context menu and the attachment toolbar. */
export function FileMenuItems({ file, ...actions }: FileMenuActions & { file: FileSummary }) {
  const { t } = useTranslation("note");
  const attachment = isAttachment(file.id);
  return (
    <>
      {isReadOnlyFile(file.id) && (
        <ContextMenuItem disabled={!file.filePath} onClick={() => file.filePath && openInDefaultApp(file.filePath)}>
          <ExternalLink />
          {t("openInDefaultApp")}
        </ContextMenuItem>
      )}
      {attachment && (
        <ContextMenuItem disabled={!file.filePath} onClick={() => file.filePath && chooseApplication(file.filePath)}>
          <FolderOpen />
          {t("fileView.choose")}
        </ContextMenuItem>
      )}
      {file.filePath && <CollaborateFiles ids={[file.id]} />}
      <FileLocationItems {...actions} file={file} onRenameNote={undefined} />
      <ContextMenuSeparator />
      {!attachment && (
        <>
          <ContextMenuItem onClick={() => actions.onTogglePinNote?.(file)}>
            {file.isPinned ? <PinOff /> : <Pin />}
            {t(file.isPinned ? "contextMenu.unpin" : "contextMenu.pin")}
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuItem onClick={() => actions.onRenameNote?.(file)}>
        <Pencil />
        {t("contextMenu.rename")}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => actions.onDuplicateNote?.(file)}>
        <Copy />
        {t("contextMenu.duplicate")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {!attachment && (
        <>
          <ContextMenuItem onClick={() => actions.onPushToGitHub?.(file)}>
            <Github />
            {t("contextMenu.pushToGitHub")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <NoteExportMenu noteId={file.id} actions={actions.exportActions} />
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuItem variant="destructive" onClick={() => actions.onDeleteNote?.(file)}>
        <Trash2 />
        {t(attachment ? "contextMenu.deleteFile" : "contextMenu.delete")}
      </ContextMenuItem>
    </>
  );
}

export function FileLocationItems<T>({
  file,
  ...actions
}: {
  file: T;
  onShowNoteInExplorer?: (file: T) => void;
  onCopyNoteRelativePath?: (file: T) => void;
  onCopyNoteAbsolutePath?: (file: T) => void;
  onRenameNote?: (file: T) => void;
}) {
  const { t } = useTranslation("note");
  return (
    <>
      <ContextMenuItem disabled={!actions.onShowNoteInExplorer} onClick={() => actions.onShowNoteInExplorer?.(file)}>
        <FolderOpen />
        {t("contextMenu.showInExplorer")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        data-menu-copy-path
        disabled={!actions.onCopyNoteRelativePath}
        onClick={() => actions.onCopyNoteRelativePath?.(file)}
      >
        <ListTree />
        {t("contextMenu.copyRelativePath")}
      </ContextMenuItem>
      <ContextMenuItem
        disabled={!actions.onCopyNoteAbsolutePath}
        onClick={() => actions.onCopyNoteAbsolutePath?.(file)}
      >
        <HardDrive />
        {t("contextMenu.copyAbsolutePath")}
      </ContextMenuItem>
      {actions.onRenameNote && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => actions.onRenameNote?.(file)}>
            <Pencil />
            {t("contextMenu.rename")}
          </ContextMenuItem>
        </>
      )}
    </>
  );
}
