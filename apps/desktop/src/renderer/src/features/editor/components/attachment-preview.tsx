import { useState } from "react";
import { useTranslation } from "react-i18next";
import { workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";
import type { Note } from "@/types";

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
