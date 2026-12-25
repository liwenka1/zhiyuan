import icons from "virtual:workspace-file-icons";
import { extension } from "@shared/workspace-files";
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

export function WorkspaceFileIcon({ id, className }: { id: string; className?: string }) {
  return <Icon name={fileIcon(id)} className={className} />;
}
