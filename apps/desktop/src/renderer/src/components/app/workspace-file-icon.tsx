import { useState } from "react";
import icons from "virtual:workspace-file-icons";
import { extension, workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";
import type { FileType } from "@/lib/file-filter";
import { cn } from "@/lib/utils";
import { getWorkspaceEntryName } from "@/lib/workspace-paths";

function fileIcon(id: string) {
  const name = getWorkspaceEntryName(id).toLowerCase();
  if (Object.hasOwn(icons.names, name)) return icons.names[name];
  const ext = extension(name);
  if (Object.hasOwn(icons.extensions, ext)) return icons.extensions[ext];
  return ext ? "file" : icons.kinds.markdown;
}

function Icon({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      data-file-icon={name}
      className={cn("pointer-events-none inline-block size-4 shrink-0 bg-contain bg-center bg-no-repeat", className)}
    />
  );
}

export function FileTypeIcon({ type }: { type: FileType }) {
  const name = type.startsWith(".") ? fileIcon(type) : icons.kinds[type as keyof typeof icons.kinds];
  return <Icon name={name} />;
}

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
  return <Icon name={fileIcon(id)} className={className} />;
}
