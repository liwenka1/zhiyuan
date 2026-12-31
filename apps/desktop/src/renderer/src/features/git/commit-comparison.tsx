import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftToLine, ArrowRightToLine } from "lucide-react";
import type {
  GitAction,
  GitComparison,
  GitRestorePreview,
  GitRestoreRequest,
  GitRestoreSelection,
  LocalRepository
} from "@shared/git";
import { Button } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { Comparison } from "../versions/comparison";

type Props = {
  hash: string;
  file: string;
  repo: LocalRepository;
  diff: Extract<GitComparison, { kind: "text" }>;
  busy: boolean;
  apply: (action: GitAction) => Promise<boolean>;
  showWorking: () => void;
  cancelRef: Ref<HTMLButtonElement>;
  requested?: "before" | "after";
  clearRequest: () => void;
};

type Notice =
  | { status: "checking" | "restored" }
  | Exclude<GitRestorePreview, { status: "ready" }>
  | { status: "ready"; action: Extract<GitAction, { type: "restore" }>; create: boolean; ordinal?: number };

export function CommitComparison({
  hash,
  file,
  repo,
  diff,
  busy,
  apply,
  showWorking,
  cancelRef,
  requested,
  clearRequest
}: Props) {
  const { t } = useTranslation("editor", { keyPrefix: "git" });
  const [notice, setNotice] = useState<Notice>();
  const sequence = useRef(0);

  function cancel() {
    sequence.current++;
    setNotice(undefined);
  }

  async function preview(selection: GitRestoreSelection, ordinal?: number) {
    if (busy) return;
    const id = ++sequence.current;
    const request: GitRestoreRequest = {
      hash,
      file,
      head: repo.head,
      stagedKey: repo.stagedKey,
      ...selection
    };
    setNotice({ status: "checking" });
    try {
      const result = unwrapIpcResult(await window.api.git.previewRestore(request));
      if (sequence.current !== id) return;
      if (result.status !== "ready") setNotice(result);
      else
        setNotice({
          status: "ready",
          action: { type: "restore", ...request, key: result.key },
          create: result.create,
          ordinal
        });
    } catch {
      if (sequence.current === id) setNotice({ status: "unavailable" });
    }
  }
  const previewRequested = useEffectEvent((side: "before" | "after") => {
    clearRequest();
    if (diff[side] !== null) void preview({ side });
  });
  useEffect(() => {
    if (requested) previewRequested(requested);
  }, [requested]);
  const confirm = notice?.status === "ready" ? notice : undefined;
  const message = confirm
    ? confirm.action.chunk
      ? "confirmChunk"
      : confirm.create
        ? "confirmCreate"
        : confirm.action.side === "before"
          ? "confirmBefore"
          : "confirmAfter"
    : notice?.status;
  const canShowWorking =
    (notice?.status === "restored" || notice?.status === "unstaged" || notice?.status === "overlap") &&
    repo.files.some((row) => row.file === file && row.area === "working");

  return (
    <>
      <Comparison
        before={diff.before}
        after={diff.after}
        left={t("before")}
        right={t(diff.after === null ? "deleted" : "after")}
        pendingChange={confirm?.ordinal}
        onNavigate={notice?.status === "checking" || confirm?.ordinal ? cancel : undefined}
        onRestore={(chunk, ordinal) => void preview({ side: "before", chunk }, ordinal)}
      />
      <footer
        data-git-restore
        className="border-divider flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-2"
      >
        {notice && message ? (
          <>
            <span
              role="status"
              data-git-restore-state={notice.status}
              className="text-muted-foreground mr-auto min-w-[9rem] flex-1 text-xs leading-5 wrap-anywhere"
            >
              {t("restore." + message, { changeNumber: confirm?.ordinal })}
            </span>
            <Button ref={cancelRef} size="sm" variant="ghost" data-git-restore-cancel disabled={busy} onClick={cancel}>
              {t(confirm || notice.status === "checking" ? "restore.cancel" : "restore.done")}
            </Button>
            {canShowWorking && (
              <Button data-git-show-working variant="outline" size="sm" disabled={busy} onClick={showWorking}>
                {t("restore.show")}
              </Button>
            )}
            {confirm && (
              <Button
                data-git-restore-confirm
                size="sm"
                disabled={busy}
                onClick={async () => {
                  const ok = await apply(confirm.action);
                  setNotice(ok ? { status: "restored" } : undefined);
                }}
              >
                {t("restore.confirm")}
              </Button>
            )}
          </>
        ) : (
          <>
            {diff.before !== null && (
              <Button
                data-git-restore-before
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void preview({ side: "before" })}
              >
                <ArrowLeftToLine />
                {t("restore.before")}
              </Button>
            )}
            {diff.after !== null && (
              <Button
                data-git-restore-after
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void preview({ side: "after" })}
              >
                <ArrowRightToLine />
                {t("restore.after")}
              </Button>
            )}
          </>
        )}
      </footer>
    </>
  );
}
