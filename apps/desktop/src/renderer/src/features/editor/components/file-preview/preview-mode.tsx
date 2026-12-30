import { Tooltip } from "@base-ui/react/tooltip";
import { CodeXml, Eye, LockKeyhole, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export function PreviewMode({
  preview,
  onToggle,
  notice
}: {
  preview?: boolean;
  onToggle?: (pressed: boolean) => void;
  notice?: "contentOnly" | "static";
}) {
  const { t } = useTranslation("note");
  const label = onToggle ? t(preview ? "fileView.source" : "fileView.preview") : t("fileView.readOnly");
  const hint = onToggle ? t(preview ? "fileView.editSource" : "fileView.openPreview") : label;
  const info = notice ? t(notice === "static" ? "fileView.static" : "fileView.contentOnly") : "";
  if (!onToggle && !notice)
    return (
      <span data-preview-readonly className="text-muted-foreground flex shrink-0 items-center gap-1 px-1 text-xs">
        <LockKeyhole className="size-3.5" />
        <span className="@max-[605px]/filebar:sr-only">{label}</span>
      </span>
    );
  return (
    <Tooltip.Root>
      {onToggle ? (
        <Tooltip.Trigger
          aria-label={hint}
          data-source-mode={preview ? "edit" : "preview"}
          render={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onToggle(!preview)}
              className="text-muted-foreground h-7 gap-1 text-xs"
            />
          }
        >
          {preview ? <CodeXml /> : <Eye />}
          {label}
          {notice && <ShieldCheck className="size-3.5" />}
        </Tooltip.Trigger>
      ) : (
        <Tooltip.Trigger
          aria-label={info}
          className="text-muted-foreground hover:text-foreground flex h-7 items-center gap-1 rounded px-1 text-xs"
        >
          <LockKeyhole className="size-3.5" />
          {label}
        </Tooltip.Trigger>
      )}
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-50" side="bottom" sideOffset={6}>
          <Tooltip.Popup
            role="tooltip"
            className="bg-popover text-popover-foreground max-w-64 rounded-md border px-3 py-2 text-xs shadow-md"
          >
            {onToggle && hint}
            {info && <div>{info}</div>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
