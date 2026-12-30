import { HistoryStoragePanel } from "./history-storage";
import { WorkspacePrivacy } from "@/features/git/workspace-privacy";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleAlert, Link2, LoaderCircle, Plug, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unwrapIpcResult } from "@/lib/ipc-utils";
import type { CodexConnection, ConnectionAction } from "@shared/collaboration";

export function CodexConnectionPanel({ onReady }: { onReady?: (ready: boolean) => void }) {
  const { t } = useTranslation("common", { keyPrefix: "codex" });
  const [connection, setConnection] = useState<CodexConnection>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const working = useRef(false);
  const generation = useRef(0);
  const state = connection?.state;
  const ready = state === "connected";
  useEffect(() => {
    let alive = true;
    async function refresh() {
      if (working.current) return;
      const sequence = ++generation.current;
      const result = await window.api.collaboration.connection("status").catch(() => null);
      if (!alive || generation.current !== sequence) return;
      const next: CodexConnection = result?.ok ? result.value : { state: "unavailable" };
      setConnection(next);
      setMessage("");
      setConfirm(false);
    }
    void refresh();
    const off = window.api.collaboration.onConnectionChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      off();
      window.removeEventListener("focus", refresh);
    };
  }, []);
  useEffect(() => {
    onReady?.(ready);
  }, [onReady, ready]);

  async function perform(action: ConnectionAction) {
    if (working.current) return;
    working.current = true;
    ++generation.current;
    setBusy(true);
    setConfirm(false);
    setMessage("");
    try {
      const result = unwrapIpcResult(await window.api.collaboration.connection(action));
      setConnection(result);
      if (result.tested === false) setMessage("failed");
      else if (result.tested) setMessage(action === "test" ? "verified" : "enabled");
      else if (action === "disconnect" && result.state === "available") setMessage("removed");
    } catch {
      setMessage("failed");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const compact = !!onReady;
  if (compact && ready) return <WorkspacePrivacy where="share" />;
  const failed = message === "failed";
  const issue = failed || state === "invalid" || state === "conflict" || state === "unavailable";
  return (
    <section data-connection={state ?? "checking"} className="min-w-0 space-y-4">
      {!compact && (
        <header className="space-y-1.5">
          <h2 className="text-sm font-medium">{t("title")}</h2>
          <p className="text-muted-foreground text-xs leading-relaxed">{t("intro")}</p>
        </header>
      )}
      <div className="border-border bg-card/40 rounded-lg border p-4">
        <div className="flex items-center gap-2">
          <Plug className="text-muted-foreground size-4" />
          <h3 className="text-sm font-medium">Codex</h3>
          <span role="status" className="text-muted-foreground ml-auto inline-flex items-center gap-1.5 text-xs">
            {busy || !state ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : ready && !issue ? (
              <CheckCircle2 className="text-primary size-3.5" />
            ) : issue || state === "repair" ? (
              <CircleAlert className="size-3.5" />
            ) : null}
            {t(failed ? "failure" : (state ?? "checking"))}
          </span>
        </div>
        {state && !failed && (
          <p className="text-muted-foreground mt-3 text-xs leading-relaxed">{t("details." + state)}</p>
        )}
        {message && (
          <p
            className="mt-2 text-xs leading-relaxed"
            data-connection-message={message}
            role={failed ? "alert" : "status"}
          >
            {t(message)}
          </p>
        )}
        {confirm && <p className="text-destructive mt-3 text-xs leading-relaxed">{t("warning")}</p>}
        {state && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {confirm ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                  {t("cancel")}
                </Button>
                <Button
                  data-confirm-disconnect
                  size="sm"
                  variant="destructive"
                  onClick={() => void perform("disconnect")}
                >
                  {t("confirm")}
                </Button>
              </>
            ) : (
              <>
                {(ready || state === "repair") && (
                  <Button
                    data-disconnect
                    disabled={busy}
                    className="text-muted-foreground mr-auto"
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirm(true)}
                  >
                    <Unplug />
                    {t("disconnect")}
                  </Button>
                )}
                {!ready && state !== "repair" && (
                  <Button
                    data-redetect
                    disabled={busy}
                    variant="outline"
                    size="sm"
                    onClick={() => void perform("status")}
                  >
                    <RefreshCw />
                    {t("refresh")}
                  </Button>
                )}
                {state === "connected" && (
                  <Button
                    data-test-connection
                    disabled={busy}
                    variant="outline"
                    size="sm"
                    onClick={() => void perform("test")}
                  >
                    {t("test")}
                  </Button>
                )}
                {(state === "available" || state === "missing") && (
                  <Button data-connect disabled={busy} size="sm" onClick={() => void perform("connect")}>
                    <Link2 />
                    {t("connect")}
                  </Button>
                )}
                {state === "repair" && (
                  <Button data-repair disabled={busy} size="sm" onClick={() => void perform("repair")}>
                    <RefreshCw />
                    {t("fix")}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {!compact && <p className="text-muted-foreground text-xs leading-relaxed">{t("privacy")}</p>}
      <WorkspacePrivacy where={compact ? "share" : "settings"} />
      {!compact && <HistoryStoragePanel />}
    </section>
  );
}
