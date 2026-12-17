import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ExternalLink, FolderOpen, Terminal } from "lucide-react";
import { workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";
import { openInDefaultApp } from "@/lib/open-workspace-file";
import { IconButton } from "@/components/ui/button";
import { useNoteStore, useViewStore } from "@/stores";
import type { Note } from "@/types";

export function AttachmentToolbar({ file, onShow }: { file: Note; onShow?: (file: Note) => void }) {
  const { t } = useTranslation("note");
  const previous = useNoteStore((state) => state.openNoteIds.at(-2));
  const select = useNoteStore((state) => state.selectNote);
  const terminal = useViewStore((state) => state.isTerminalOpen);
  const setTerminal = useViewStore((state) => state.setTerminalOpen);
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 px-3">
      {previous && (
        <IconButton aria-label={t("backToPrevious")} onClick={() => select(previous)}>
          <ArrowLeft />
        </IconButton>
      )}
      <span title={file.id} className="mx-1 flex-1 truncate text-sm font-medium">
        {file.title}
      </span>
      <IconButton aria-label={t("contextMenu.showInExplorer")} onClick={() => onShow?.(file)}>
        <FolderOpen />
      </IconButton>
      <IconButton aria-label={t("openInDefaultApp")} onClick={() => file.filePath && openInDefaultApp(file.filePath)}>
        <ExternalLink />
      </IconButton>
      <IconButton
        aria-label={t("editor:toolbar.terminal")}
        aria-pressed={terminal}
        onClick={() => setTerminal(!terminal)}
      >
        <Terminal />
      </IconButton>
    </div>
  );
}

export function AttachmentPreview({ file }: { file: Note }) {
  const { t } = useTranslation("note");
  const [failed, setFailed] = useState(false);
  const kind = workspaceFileKind(file.id);
  const props = {
    src: file.filePath && workspaceMediaUrl(file.filePath, file.updatedAt),
    className: "max-h-full max-w-full object-contain",
    onError: () => setFailed(true)
  };
  return (
    <div
      data-active-note
      data-note-preview
      tabIndex={-1}
      aria-label={file.title}
      className="flex h-full min-w-0 items-center justify-center p-6 outline-none"
    >
      {failed ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("previewFailed")}
        </p>
      ) : kind === "image" ? (
        <img {...props} alt={file.title} draggable={false} />
      ) : kind === "audio" ? (
        <audio {...props} controls aria-label={file.title} />
      ) : (
        <video {...props} controls aria-label={file.title} />
      )}
    </div>
  );
}
