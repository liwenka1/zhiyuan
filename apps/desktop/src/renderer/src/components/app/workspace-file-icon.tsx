import { useState } from "react";
import { FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo } from "lucide-react";
import { workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";

const icons = {
  image: FileImage,
  audio: FileAudio,
  video: FileVideo,
  archive: FileArchive,
  document: FileText,
  text: FileText,
  markdown: FileText
};

export function WorkspaceFileIcon({
  id,
  path,
  updatedAt,
  className
}: {
  id: string;
  path?: string;
  updatedAt?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const kind = workspaceFileKind(id);
  if (path && (kind === "image" || kind === "video")) {
    const src = workspaceMediaUrl(path, updatedAt);
    if (src !== failed) {
      const props = {
        src,
        className: "pointer-events-none size-8 shrink-0 rounded object-cover",
        draggable: false,
        onError: () => setFailed(src)
      };
      return kind === "image" ? (
        <img {...props} alt="" loading="lazy" decoding="async" />
      ) : (
        <video {...props} aria-hidden muted preload="metadata" />
      );
    }
  }
  const Icon = /\.(xlsx?|csv|tsv|ods)$/i.test(id) ? FileSpreadsheet : icons[kind ?? "markdown"];
  return <Icon aria-hidden className={className} />;
}
