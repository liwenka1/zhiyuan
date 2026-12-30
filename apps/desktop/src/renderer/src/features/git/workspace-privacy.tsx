import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck, ShieldAlert, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { PrivateGitInfo } from "@shared/git";

export function WorkspacePrivacy({ where }: { where: "settings" | "git" | "share" }) {
  const root = useWorkspaceStore((s) => s.workspacePath);
  return root ? <Privacy key={root} where={where} /> : null;
}

function Privacy({ where }: { where: "settings" | "git" | "share" }) {
  const { i18n } = useTranslation();
  const l = (zh: string, en: string) => (i18n.language.startsWith("zh") ? zh : en);
  const [info, setInfo] = useState<PrivateGitInfo>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [hide, setHide] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    let live = true;
    void window.api.git
      .privacy()
      .then(unwrapIpcResult)
      .then((r) => {
        if (live) {
          setInfo(r);
          setError(false);
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  async function protect() {
    setBusy(true);
    try {
      const next = unwrapIpcResult(await window.api.git.privacy(true));
      setInfo(next);
      setApplied(true);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const s = info?.state;
  const small = where !== "settings";
  if (
    hide ||
    s === "outside" ||
    (!s && !error) ||
    (small && !applied && !error && (s === "ignored" || (where === "git" && !info?.exists && s !== "tracked")))
  )
    return null;
  const good = s === "ignored" && !error;
  const Shield = good ? ShieldCheck : ShieldAlert;
  return (
    <div
      role="status"
      data-private-git={s}
      className={
        small
          ? "bg-muted/60 flex shrink-0 flex-wrap items-center gap-2 px-3 py-2 text-xs leading-relaxed"
          : "border-border bg-card/40 flex flex-wrap items-center gap-2 rounded-lg border p-4 text-xs leading-relaxed"
      }
    >
      <Shield className={good ? "text-primary size-4" : "size-4 text-amber-600 dark:text-amber-400"} />
      <div className="min-w-32 flex-1 wrap-anywhere">
        {!small && <h3 className="mb-1 text-sm font-medium">{l("协作目录保护", "Collaboration folder protection")}</h3>}
        {error
          ? l("未能核实本机忽略规则，请检查仓库权限。", "Cannot verify local exclusions. Check repository permissions.")
          : s === "tracked"
            ? l(
                ".zhiyuan 内已有文件被跟踪。请在提交前检查暂存区和历史，忽略规则不能移除已跟踪的内容。",
                "Files in .zhiyuan are tracked. Review the index and history. Ignore rules cannot untrack them."
              )
            : good
              ? l("Git 已忽略 .zhiyuan/。", "Git ignores .zhiyuan/.")
              : s === "overridden"
                ? l(
                    "更高优先级的规则覆盖了本机设置，请检查 .gitignore。",
                    "Check .gitignore for rules overriding the local exclusion."
                  )
                : s === "manual"
                  ? l(
                      "请在仓库根目录检查 .zhiyuan/ 的忽略规则。",
                      "Check the ignore rules for .zhiyuan/ at the repository root."
                    )
                  : l(
                      "终端等工具可能提交 .zhiyuan/ 中的历史和知识库资料。",
                      "Other Git clients may stage history and library data in .zhiyuan/."
                    )}
        {!small && (
          <p className="text-muted-foreground mt-1">
            {l(
              "只写入本机当前仓库的 .git/info/exclude，不会改动 .gitignore。复制或同步整个文件夹仍会包含这些资料。",
              "The local rule goes in .git/info/exclude. Folder copies and sync may still include these files."
            )}
          </p>
        )}
      </div>
      {error ? (
        <Button size="xs" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {l("重试", "Retry")}
        </Button>
      ) : (
        s === "exposed" && (
          <Button
            data-private-ignore
            disabled={busy}
            size="xs"
            variant="outline"
            aria-description={l("将 /.zhiyuan/ 添加到 .git/info/exclude", "Add /.zhiyuan/ to .git/info/exclude")}
            onClick={() => void protect()}
          >
            {l("仅本仓库忽略", "Ignore locally")}
          </Button>
        )
      )}
      {small && (
        <IconButton size="icon-xs" aria-label={l("关闭提示", "Dismiss")} onClick={() => setHide(true)}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
