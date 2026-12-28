import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import type { GitFile } from "@shared/git";
import type { PendingPull } from "./git-activity";

type Mark = "M" | "A" | "!" | "✓";
export function decorations(rows: GitFile[], pending?: PendingPull) {
  const files = new Map<string, Mark>(),
    folders = new Map<string, Mark>();
  function add(file: string, mark: Mark) {
    if (!files.has(file) || mark === "!") files.set(file, mark);
    let index = file.lastIndexOf("/");
    while (index > 0) {
      const parent = file.slice(0, index);
      if (!folders.has(parent) || mark === "!") folders.set(parent, mark);
      index = parent.lastIndexOf("/");
    }
  }
  for (const row of rows) {
    add(row.file, row.code === "U" ? "!" : row.code === "A" || row.code === "C" ? "A" : "M");
    if (row.previous) add(row.previous, "M");
  }
  for (const { file } of pending?.plan.conflicts ?? []) add(file, pending?.drafts.get(file)?.done ? "✓" : "!");
  return { files, folders };
}

export const GitMarksContext = createContext(decorations([]));
export function useGitMarks() {
  return useContext(GitMarksContext);
}

export function GitMark({ file, folder }: { file?: string; folder?: string }) {
  const { t } = useTranslation("editor", { keyPrefix: "git.pull" });
  const activity = useGitMarks();
  const mark = folder ? activity.folders.get(folder) : file ? activity.files.get(file) : undefined;
  if (!mark) return null;
  const color =
    mark === "!"
      ? "text-orange-700 dark:text-orange-400"
      : folder
        ? "text-muted-foreground"
        : mark === "A" || mark === "✓"
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-blue-700 dark:text-blue-400";
  const label = folder
    ? t(mark === "!" ? "folderConflict" : "folderChanged")
    : t(mark === "!" ? "conflicted" : mark === "✓" ? "draftReady" : mark === "A" ? "added" : "modified");
  return (
    <span
      data-git-mark={mark}
      data-git-path={file ?? folder}
      aria-label={label}
      title={label}
      className={color + " inline-flex shrink-0 items-center justify-center font-mono text-xs font-semibold"}
    >
      {folder ? <span className="size-1.5 rounded-full bg-current opacity-75" /> : mark}
    </span>
  );
}
