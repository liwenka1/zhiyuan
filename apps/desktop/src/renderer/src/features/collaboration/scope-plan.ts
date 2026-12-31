import { isMaterial, type ShareNotes } from "@shared/collaboration";
import { workspaceFileKind, workspaceFileMode } from "@shared/workspace-files";
import { parentFolderId } from "@/lib/workspace-paths";
import type { FileTarget } from "./entry";

export function canShareFile(id: string) {
  return !/^wiki\//i.test(id) && (isMaterial(id) || workspaceFileMode(id) === "edit");
}

type FileItem = { id: string; filePath?: string | null };
export function planScope(notes: FileItem[], folder?: string, target?: FileTarget) {
  const all = notes.filter((n) => n.filePath && canShareFile(n.id)).map((n) => n.id);
  const available = all.filter(isMaterial);
  const markdown = all.filter((id) => workspaceFileKind(id) === "markdown");
  const project = all.filter((id) => workspaceFileMode(id) === "edit");
  // A missing/unsaved target invalidates the command. Known unsupported files stay visible as exclusions.
  const input = [...new Set(target?.ids)];
  const requested = input.filter(canShareFile);
  const skipped = input.filter((id) => !canShareFile(id));
  if (target) {
    const paths = new Set(notes.filter((note) => note.filePath).map((note) => note.id));
    if (!requested.length || input.some((id) => !paths.has(id))) return;
  }
  const documents = requested.filter(isMaterial);
  const selected = requested.filter((id) => !isMaterial(id));
  const code = selected.some((id) => workspaceFileKind(id) !== "markdown");
  const options: ShareNotes[] = [];
  let parent = folder ?? "";
  if (target?.selection && (input.length !== 1 || code || !selected.length)) return;
  if (selected.length === 1 && !code) {
    parent = parentFolderId(selected[0]) ?? "";
    if (target?.selection)
      options.push({ scope: "selection", folder: parent, ids: selected, selection: target.selection });
    options.push({ scope: "note", folder: parent, ids: selected });
  }
  if (parent)
    options.push({ scope: "folder", folder: parent, ids: markdown.filter((id) => id.startsWith(parent + "/")) });
  const subset = selected.length > 1 && !code;
  if (markdown.length) options.push({ scope: "workspace", folder: "", ids: subset ? selected : markdown });
  const projectChoice: ShareNotes = { scope: "project", folder: "", ids: code ? selected : project };
  if (code) options.unshift(projectChoice);
  else options.push(projectChoice);
  // Only explicit file/folder commands supply a default scope. Never infer it from a hidden editor.
  options.splice(folder || selected.length ? options.length : 0, 0, { scope: "materials", folder: "", ids: [] });
  return { options, available, documents, subset, code, skipped };
}
