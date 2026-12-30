import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import { useWorkspaceStore } from "@/stores";
import type { HistoryStorage } from "@shared/workspace-care";

const size = (n: number) =>
  n < 1024 ? n + " B" : n < 1024 ** 2 ? (n / 1024).toFixed(1) + " KB" : (n / 1024 ** 2).toFixed(1) + " MB";

export function HistoryStoragePanel() {
  const root = useWorkspaceStore((s) => s.workspacePath);
  return root ? <Storage key={root} /> : null;
}
function Storage() {
  const { i18n } = useTranslation();
  const l = (zh: string, en: string) => (i18n.language.startsWith("zh") ? zh : en);
  const [report, setReport] = useState<HistoryStorage>();
  const [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState(false);
  async function inspect(token?: string) {
    setBusy(true);
    setError(false);
    try {
      setReport(unwrapIpcResult(await window.api.collaboration.storage(token)));
    } catch {
      setError(true);
      setReport(undefined);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }
  return (
    <div className="border-border bg-card/40 space-y-2 rounded-lg border p-4 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <HardDrive className="text-muted-foreground size-4" />
        <h3 className="text-sm font-medium">{l("工作区协作历史", "Workspace history")}</h3>
        <span data-history-size className="ml-auto tabular-nums">
          {report && size(report.bytes)}
        </span>
        <Button size="xs" data-storage-check variant="outline" disabled={busy} onClick={() => void inspect()}>
          {l("检查占用", "Check storage")}
        </Button>
      </div>
      <p className="text-muted-foreground leading-relaxed">
        {l(
          "仅统计此工作区的任务和文件快照。只清理超过 7 天、没有任何版本或备份引用的快照。",
          "Counts tasks and snapshots in this workspace. Only snapshots older than 7 days with no version or backup references can be cleaned."
        )}
      </p>
      <div role="status" className="flex flex-wrap items-center gap-2 empty:hidden">
        {busy
          ? l("正在核对记录…", "Checking history…")
          : error
            ? l("记录有变化或无法读取，请重新检查。", "History changed or is unreadable. Check again.")
            : report?.blocked
              ? l(
                  "有待写入、异常记录或保留的 .damaged 副本，已暂停清理。",
                  "Pending records, damaged data or retained .damaged copies prevent cleanup."
                )
              : report &&
                (!report.orphans ? (
                  l("没有可清理的快照", "No unused snapshots")
                ) : (
                  <>
                    <span className="mr-auto">
                      {l("可清理", "Unused")} {size(report.reclaimable)} · {report.orphans} {l("份快照", "snapshots")}
                    </span>
                    {confirm ? (
                      <>
                        <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>
                          {l("取消", "Cancel")}
                        </Button>
                        <Button
                          size="xs"
                          data-storage-confirm
                          variant="destructive"
                          onClick={() => void inspect(report.token)}
                        >
                          {l("确认永久清理", "Delete permanently")}
                        </Button>
                      </>
                    ) : (
                      <Button size="xs" variant="outline" data-storage-clean onClick={() => setConfirm(true)}>
                        {l("清理", "Clean up")}
                      </Button>
                    )}
                  </>
                ))}
      </div>
    </div>
  );
}
