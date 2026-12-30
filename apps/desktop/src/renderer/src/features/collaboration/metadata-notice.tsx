import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { MetadataIssue } from "@shared/workspace-care";

export function MetadataNotice({
  issues,
  reload,
  name
}: {
  issues: MetadataIssue[];
  reload: () => void;
  name?: string;
}) {
  const { i18n } = useTranslation();
  const l = (zh: string, en: string) => (i18n.language.startsWith("zh") ? zh : en);
  const [index, setIndex] = useState(0);
  const [confirm, setConfirm] = useState<string>();
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const issue = issues[Math.min(issues.length - 1, index)];
  if (!issue) return null;
  const { backup, kind, id } = issue;
  const target =
    kind === "history"
      ? l("任务 ", "Task ") + id.slice(0, 8)
      : kind === "registry"
        ? l("知识库目录", "Library directory")
        : (name ?? id) + (kind === "library" ? l(" 的索引", " index") : l(" 的本机草稿", " local drafts"));
  async function handle(type: "locate" | "recover") {
    setBusy(true);
    try {
      unwrapIpcResult(await window.api.collaboration.metadata({ type, issue }));
      if (type === "recover") reload();
    } catch {
      setFailure(true);
    } finally {
      setBusy(false);
      setConfirm(undefined);
    }
  }
  return (
    <div
      data-metadata-issue={kind}
      role="alert"
      className="flex max-h-[42%] shrink-0 flex-wrap items-center gap-2 overflow-auto bg-amber-500/10 px-4 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
    >
      <AlertTriangle className="size-4 shrink-0" />
      <div className="min-w-40 flex-1 wrap-anywhere">
        <strong>
          {target}
          {l(" 无法读取", " is unreadable")}
        </strong>
        {confirm && backup?.token === confirm ? (
          <p>
            {l(
              "将用备份替换损坏的记录，原件保留为 .damaged 副本。不会回滚正文。",
              "Replace this record from backup and keep the damaged copy. Note contents will stay unchanged."
            )}{" "}
            {new Date(backup.time).toLocaleString(i18n.language)}
          </p>
        ) : (
          <p>
            {failure
              ? l("文件可能发生了变化或无访问权限，请重试。", "Check access or retry after a file change.")
              : kind === "history"
                ? l(
                    "其他任务仍可查看，修复前暂停版本恢复。",
                    "Other tasks are readable. Version restores are paused until repair."
                  )
                : l("请检查本机文件或从备份恢复。", "Check the local file or restore a backup.")}
          </p>
        )}
      </div>
      {confirm && backup?.token === confirm ? (
        <>
          <Button variant="ghost" disabled={busy} size="xs" onClick={() => setConfirm(undefined)}>
            {l("取消", "Cancel")}
          </Button>
          <Button data-confirm-metadata disabled={busy} size="xs" onClick={() => void handle("recover")}>
            {l("确认恢复", "Confirm restore")}
          </Button>
        </>
      ) : (
        <>
          {issues.length > 1 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setIndex((index + 1) % issues.length);
                setFailure(false);
              }}
            >
              {Math.min(issues.length, index + 1)} / {issues.length} →
            </Button>
          )}
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void handle("locate")}>
            {l("定位文件", "Locate")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            data-retry-metadata
            disabled={busy}
            onClick={() => {
              setFailure(false);
              reload();
            }}
          >
            {l("重试", "Retry")}
          </Button>
          {backup && (
            <Button
              variant="outline"
              data-restore-metadata
              size="xs"
              disabled={busy}
              onClick={() => setConfirm(backup.token)}
            >
              {l("从备份恢复", "Restore backup")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
