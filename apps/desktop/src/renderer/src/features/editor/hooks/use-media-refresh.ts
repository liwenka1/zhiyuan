import { useEffect, type RefObject } from "react";
import { decodeLocalResourceUrl } from "@shared/resource-path";
import { getWorkspaceRelativePath } from "@/lib/workspace-paths";
import { useNoteStore } from "@/stores";

let mediaRevision = 0;

function mediaId(url: string, workspace: string) {
  if (!/^local-(?:media|resource):\/\//.test(url)) return;
  try {
    const path = decodeLocalResourceUrl(url.replace(/^local-media:/, "local-resource:"));
    const relative = getWorkspaceRelativePath(workspace, path);
    if (!relative) return;
    // A local media URL can still contain a relative path such as notes/../cover.png.
    const parts: string[] = [];
    for (const part of relative.split("/")) {
      if (part === "..") {
        if (!parts.pop()) return;
      } else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  } catch {
    return;
  }
}

/** Retry missing or changed local resources without replacing the preview or restarting unrelated media. */
export function useMediaRefresh(
  ref: RefObject<HTMLElement | null>,
  html: string,
  workspace: string | null | undefined,
  onRefresh?: () => void
) {
  useEffect(() => {
    if (!ref.current || !workspace || !html) return;
    const resources = new Map<string, Array<(version: string) => void>>();
    for (const element of ref.current.querySelectorAll("img, audio, video, source")) {
      for (const attribute of ["src", "poster"]) {
        const value = element.getAttribute(attribute);
        if (!value) continue;
        const id = mediaId(value, workspace);
        if (!id) continue;
        const refresh = resources.get(id) ?? [];
        refresh.push((version) => {
          const url = new URL(value);
          url.searchParams.set("__refresh", version);
          element.setAttribute(attribute, url.href);
          if (element.tagName === "SOURCE") element.closest<HTMLMediaElement>("audio,video")?.load();
        });
        resources.set(id, refresh);
      }
    }
    if (!resources.size) return;
    const fold = (id: string) => id.normalize("NFC").toLowerCase();
    const select = (notes: ReturnType<typeof useNoteStore.getState>["notes"]) => {
      const matches = new Map(notes.filter((note) => resources.has(note.id)).map((note) => [note.id, note]));
      if (matches.size === resources.size) return matches;
      // Filesystems may fold case or Unicode. Retry the original URL and let the filesystem resolve it.
      const missing = new Map<string, string[]>();
      for (const id of resources.keys()) {
        if (matches.has(id)) continue;
        const key = fold(id);
        const ids = missing.get(key) ?? [];
        ids.push(id);
        missing.set(key, ids);
      }
      for (const note of notes) {
        const ids = missing.get(fold(note.id));
        if (ids) for (const id of ids) matches.set(id, note);
      }
      return matches;
    };
    let tracked = select(useNoteStore.getState().notes);
    return useNoteStore.subscribe((next, prev) => {
      if (next.notes === prev.notes) return;
      const updated = select(next.notes);
      let changed = false;
      for (const [id, callbacks] of resources) {
        if (updated.get(id) === tracked.get(id)) continue;
        const version = String(++mediaRevision);
        for (const refresh of callbacks) refresh(version);
        changed = true;
      }
      tracked = updated;
      if (changed) onRefresh?.();
    });
  }, [ref, html, workspace, onRefresh]);
}
