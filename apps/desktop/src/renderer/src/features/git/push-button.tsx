import { useEffect, useState } from "react";
import { CloudUpload, GitBranch, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GitPushPlan, GitPushRequest, LocalRepository } from "@shared/git";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { unwrapIpcResult } from "@/lib/ipc-utils";

interface PushButtonProps {
  repo: LocalRepository;
  busy: boolean;
  pushing: boolean;
  onPush: (request: GitPushRequest, destination: string) => void;
}

export function PushButton({ repo: { head, branch, sync }, busy, pushing, onPush }: PushButtonProps) {
  const { t } = useTranslation("editor", { keyPrefix: "git.push" });
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<GitPushPlan>();
  const [selection, setSelection] = useState("");
  const label = pushing ? t("pushing") : sync.state === "untracked" ? t("publish") : t("action");
  const ready = plan?.status === "ready" ? plan : undefined;
  const target = ready?.targets.length === 1 ? ready.targets[0] : ready?.targets.find((item) => item.key === selection);
  const destination = target && target.remote + "/" + target.branch;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    window.api.git
      .pushPlan(head, branch)
      .then((response) => {
        if (alive) setPlan(unwrapIpcResult(response));
      })
      .catch(() => {
        if (alive) setPlan({ status: "unavailable" });
      });
    return () => {
      alive = false;
    };
  }, [open, head, branch]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setPlan(undefined);
          setSelection("");
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-git-push-trigger
          disabled={busy}
          title={label}
          aria-label={label}
          className="text-primary bg-primary/10 hover:bg-primary/15 hover:text-primary aria-expanded:bg-primary/15 aria-expanded:text-primary dark:hover:bg-primary/15 @max-[208px]/changes:size-6 @max-[208px]/changes:px-0"
        >
          {pushing ? <LoaderCircle className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />}
          <span className="@max-[208px]/changes:hidden">
            {!pushing && sync.state === "untracked" ? t("publishShort") : label}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" data-git-push-panel className="max-h-(--available-height) w-76 gap-3 overflow-y-auto">
        <PopoverTitle>
          {ready?.publish
            ? t("publish")
            : sync.state === "tracked"
              ? t("count", { count: sync.outgoing.length })
              : label}
        </PopoverTitle>
        {ready && (
          <div className="bg-muted/60 flex flex-col gap-2 rounded-md p-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
              <span className="font-medium [overflow-wrap:anywhere]">{branch}</span>
              <code className="text-muted-foreground ml-auto select-text">{head.slice(0, 8)}</code>
            </div>
            {ready.targets.length > 1 ? (
              <select
                data-git-push-select
                aria-label={t("choose")}
                className="bg-background border-input focus-visible:ring-ring min-w-0 rounded border px-1 py-1.5"
                value={selection}
                onChange={(event) => setSelection(event.target.value)}
              >
                <option disabled value="">
                  {t("choose")}
                </option>
                {ready.targets.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.remote}
                  </option>
                ))}
              </select>
            ) : null}
            {destination && (
              <div className="flex items-center gap-1.5">
                <CloudUpload className="text-primary size-3.5 shrink-0" />
                <span data-git-push-destination className="[overflow-wrap:anywhere] select-text">
                  {destination}
                </span>
              </div>
            )}
          </div>
        )}
        <PopoverDescription data-git-push-state={plan?.status} className="text-xs leading-relaxed">
          {!plan
            ? t("checking")
            : plan.status !== "ready"
              ? t(plan.status)
              : plan.publish
                ? t("publishHint")
                : t("hint")}
        </PopoverDescription>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" data-git-push-cancel onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          {ready && (
            <Button
              type="button"
              size="sm"
              data-git-push-confirm
              disabled={busy || !target}
              onClick={() => {
                if (!target || !destination || busy) return;
                setOpen(false);
                onPush({ head, branch, key: target.key }, destination);
              }}
            >
              {ready.publish ? t("publish") : t("action")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
