import icons from "virtual:workspace-file-icons";
import { CodeXml } from "lucide-react";
import { extension } from "@shared/workspace-files";
import type { FileCategory, FileType } from "@/lib/file-filter";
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

const categoryIcons: Record<Exclude<FileCategory, "code">, string> = {
  markdown: icons.kinds.markdown,
  plainText: icons.extensions.txt,
  wordProcessing: icons.extensions.docx,
  spreadsheet: icons.extensions.xlsx,
  presentation: icons.extensions.pptx,
  pdf: icons.extensions.pdf,
  ebook: icons.extensions.epub,
  data: icons.extensions.json,
  image: icons.kinds.image,
  archive: icons.kinds.archive,
  audio: icons.kinds.audio,
  video: icons.kinds.video
};

export function FileTypeIcon({ type }: { type: FileType }) {
  if (type === "code") return <CodeXml aria-hidden data-file-icon="code" className="size-4" />;
  const name = type.startsWith(".") ? fileIcon(type) : categoryIcons[type as keyof typeof categoryIcons];
  return <Icon name={name} />;
}

export function WorkspaceFileIcon({ id, className }: { id: string; className?: string }) {
  return <Icon name={fileIcon(id)} className={className} />;
}
