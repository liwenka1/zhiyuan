import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldAlert, ShieldCheck, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { PrivateGitState } from "@shared/git";

function AutoIgnorePreference() {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const hint = useId();
  const [enabled, setEnabled] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    const stop = window.api.git.onAutoIgnoreChanged((next) => {
      live = false;
      setEnabled(next);
      setError(false);
    });
    void window.api.git
      .autoIgnore()
      .then(unwrapIpcResult)
      .then((next) => {
        if (live) {
          setEnabled(next);
          setError(false);
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      stop();
    };
  }, [retry]);
  async function save(next: boolean) {
    setSaving(true);
    try {
      setEnabled(unwrapIpcResult(await window.api.git.autoIgnore(next)));
      setError(false);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="bg-card/40 border-border space-y-2 rounded-lg border p-4 text-xs">
      <label className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="text-muted-foreground size-4 shrink-0" />
        {zh ? "自动忽略协作目录" : "Automatically ignore the collaboration folder"}
        <input
          data-auto-ignore
          type="checkbox"
          className="accent-primary ml-auto size-4 shrink-0"
          aria-describedby={hint}
          disabled={saving || enabled === undefined}
          checked={enabled === true}
          onChange={(event) => void save(event.target.checked)}
        />
      </label>
      <p id={hint} className="text-muted-foreground leading-relaxed wrap-anywhere">
        {zh
          ? "在各仓库的本机规则中忽略 .zhiyuan/，不改动项目的 .gitignore。关闭后保留已有规则。"
          : "Ignore .zhiyuan/ locally in each repository. The project’s .gitignore stays unchanged. Turning this off keeps existing rules."}
      </p>
      {error && (
        <div role="alert" className="flex items-center gap-2">
          {zh ? "无法读取或保存设置。" : "Could not read or save this setting."}
          <Button size="xs" variant="outline" onClick={() => setRetry((n) => n + 1)}>
            {zh ? "重试" : "Retry"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function WorkspacePrivacy({ where, index }: { where: "settings" | "git" | "share"; index?: string }) {
  const root = useWorkspaceStore((s) => s.workspacePath);
  return (
    <>
      {where === "settings" && <AutoIgnorePreference />}
      {root && <PrivacyWarning key={root} compact={where !== "settings"} index={index} />}
    </>
  );
}

function PrivacyWarning({ compact, index }: { compact: boolean; index?: string }) {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const [state, setState] = useState<PrivateGitState>();
  const [hidden, setHidden] = useState<PrivateGitState>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let request = 0;
    function show(next: PrivateGitState) {
      setState(next);
      setHidden((previous) => (previous === next ? previous : undefined));
    }
    const stop = window.api.git.onPrivacyChanged((next) => {
      request++;
      show(next.state);
    });
    const check = () => {
      const id = ++request;
      void window.api.git
        .privacy()
        .then(unwrapIpcResult)
        .then((next) => {
          if (id === request) show(next.state);
        })
        .catch(() => {
          if (id === request) show("error");
        });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      request++;
      stop();
      window.removeEventListener("focus", check);
    };
  }, [attempt, index]);
  if (!state || state === hidden || state === "outside" || state === "ignored" || state === "exposed") return null;
  const text = {
    tracked: zh
      ? ".zhiyuan/ 中的文件已被跟踪。请检查暂存区和提交历史，忽略规则无法取消跟踪。"
      : "Files in .zhiyuan/ are tracked. Review the index and history. Ignore rules cannot untrack files.",
    overridden: zh
      ? "已有规则允许提交 .zhiyuan/。请检查 .gitignore 和 .git/info/exclude。"
      : "An existing rule allows .zhiyuan/ to be staged. Check .gitignore and .git/info/exclude.",
    manual: zh
      ? "无法安全设置本机忽略规则，请在仓库根目录检查 .zhiyuan/。"
      : "Check .zhiyuan/ at the repository root. Local exclusions cannot be updated safely.",
    error: zh
      ? "无法确认 .zhiyuan/ 已被忽略。请检查 Git 和仓库写入权限。"
      : "Could not verify exclusions for .zhiyuan/. Check Git and repository permissions."
  }[state];
  return (
    <div
      role="status"
      data-private-git={state}
      className="bg-muted/60 flex shrink-0 flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
    >
      <ShieldAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="min-w-32 flex-1 leading-relaxed wrap-anywhere">{text}</span>
      <Button data-private-retry size="xs" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
        {zh ? "重试" : "Retry"}
      </Button>
      {compact && (
        <IconButton size="icon-xs" aria-label={zh ? "关闭提示" : "Dismiss"} onClick={() => setHidden(state)}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
