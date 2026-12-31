import { parentFolderId } from "@/lib/workspace-paths";

// Only ambiguous names need a second line. Count directory suffixes, without comparing every pair.
export function distinguishingPaths(files: readonly { id: string; title: string }[]) {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const title = f.title.normalize().toLowerCase();
    const group = groups.get(title);
    if (group) group.push(f.id);
    else groups.set(title, [f.id]);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const counts = new Map<string, number>();
    const choices = group.map((id) => {
      const parts = id.split("/");
      parts.pop();
      const names: string[] = [];
      for (let n = parts.length - 1; n >= 0; n--) {
        const suffix = parts.slice(n).join("/");
        counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
        names.push(suffix);
      }
      // A root-relative path disambiguates A/file vs X/A/file.
      const full = "./" + parts.join("/");
      counts.set(full, (counts.get(full) ?? 0) + 1);
      return [...names, full];
    });
    group.forEach((id, i) => labels.set(id, choices[i].find((path) => counts.get(path) === 1) ?? id));
  }
  return labels;
}

export function countByFolder(files: readonly { folderId?: string | null }[], includeChildren: boolean) {
  const direct = new Map<string, number>();
  for (const note of files) {
    if (note.folderId) direct.set(note.folderId, (direct.get(note.folderId) ?? 0) + 1);
  }
  const counts = new Map(direct);
  if (includeChildren) {
    for (const [id, count] of direct) {
      for (let parent = parentFolderId(id); parent; parent = parentFolderId(parent)) {
        counts.set(parent, (counts.get(parent) ?? 0) + count);
      }
    }
  }
  return counts;
}
