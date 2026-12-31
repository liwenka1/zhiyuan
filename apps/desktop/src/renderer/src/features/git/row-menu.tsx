import { Copy, FileDiff, Hash, Minus, Plus, ArrowLeftToLine, ArrowRightToLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GitComparison, GitFile, GitFileStatus } from "@shared/git";
import { copyItem, WorkspaceFileItems } from "@/components/app/workspace-file-items";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { useGitComparison } from "./use-git-comparison";

export function CommitItems({ hash, select }: { hash: string; select: () => void }) {
  const { t } = useTranslation("editor", { keyPrefix: "itemMenu" });
  return (
    <>
      <ContextMenuItem onClick={select}>
        <FileDiff />
        {t("diff")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem data-menu-hash onClick={() => void copyItem(hash)}>
        <Hash />
        {t("hash")}
      </ContextMenuItem>
      <ContextMenuItem
        data-menu-message
        onClick={() =>
          void copyItem(window.api.git.commitDetails(hash).then((result) => unwrapIpcResult(result).message))
        }
      >
        <Copy />
        {t("message")}
      </ContextMenuItem>
    </>
  );
}

export function MergeFileItems({
  file,
  select,
  onOpened
}: {
  file: string;
  select: (file: string) => void;
  onOpened: () => void;
}) {
  const { t } = useTranslation("editor");
  return (
    <>
      <ContextMenuItem data-menu-diff onClick={() => select(file)}>
        <FileDiff />
        {t("itemMenu.diff")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <WorkspaceFileItems file={file} onOpened={onOpened} />
    </>
  );
}

type Props = {
  row: GitFile;
  hash: string | null;
  status?: GitFileStatus;
  selected: boolean;
  current?: GitComparison;
  disabled: boolean;
  blocked: boolean;
  onOpened: () => void;
  select: (side?: "before" | "after") => void;
  stage: (view: GitComparison) => void;
};

export function GitFileItems({
  row,
  hash,
  status,
  selected,
  current,
  disabled,
  blocked,
  onOpened,
  select,
  stage
}: Props) {
  const { t } = useTranslation("editor");
  // This component mounts inside the portal. The preview, including its staging
  // key, belongs to the clicked row and never replaces the visible comparison.
  const { view } = useGitComparison({ row: selected ? undefined : row, hash, status });
  const diff = selected ? current : view;
  const staged = row.area === "staged";
  return (
    <>
      <ContextMenuItem data-menu-diff onClick={() => select()}>
        <FileDiff />
        {t("itemMenu.diff")}
      </ContextMenuItem>
      {!hash && row.code !== "U" && (
        <ContextMenuItem data-menu-stage={row.area} disabled={disabled || !diff} onClick={() => diff && stage(diff)}>
          {staged ? <Minus /> : <Plus />}
          {t(staged ? "git.unstage" : "git.stage")}
        </ContextMenuItem>
      )}
      {hash &&
        (["before", "after"] as const).map((side) => (
          <ContextMenuItem
            key={side}
            data-menu-restore={side}
            disabled={disabled || blocked || diff?.kind !== "text" || diff[side] === null}
            onClick={() => select(side)}
          >
            {side === "before" ? <ArrowLeftToLine /> : <ArrowRightToLine />}
            {t(side === "before" ? "git.restore.before" : "git.restore.after")}
          </ContextMenuItem>
        ))}
      <ContextMenuSeparator />
      <WorkspaceFileItems file={row.file} onOpened={onOpened} />
    </>
  );
}
