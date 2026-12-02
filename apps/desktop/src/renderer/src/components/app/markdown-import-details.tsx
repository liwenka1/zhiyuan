import { Dialog } from "@base-ui/react/dialog";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { SkippedMarkdownFile } from "@shared";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const details = Dialog.createHandle<readonly SkippedMarkdownFile[]>();

export function describeSkippedMarkdownFiles(files: readonly SkippedMarkdownFile[], t: TFunction<"note">) {
  if (!files.length) return undefined;
  if (files.length === 1) {
    const { fileName, reason } = files[0];
    return `${fileName || t("externalDrop.unnamedFile")} · ${t(`externalDrop.skipReasons.${reason}`)}`;
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="text-foreground cursor-pointer rounded-sm underline underline-offset-2 focus-visible:outline-2"
      onClick={(event) => {
        event.currentTarget.blur();
        details.openWithPayload(files);
      }}
    >
      {t("externalDrop.viewSkipped", { count: files.length })}
    </button>
  );
}

export function MarkdownImportDetailsDialog() {
  const { t } = useTranslation("note");
  return (
    <Dialog.Root handle={details}>
      {({ payload: files }) =>
        files && (
          <DialogContent showCloseButton={false} className="gap-4">
            <DialogHeader>
              <DialogTitle>{t("externalDrop.skippedTitle", { count: files.length })}</DialogTitle>
            </DialogHeader>
            <ul tabIndex={0} className="divide-divider max-h-[55vh] min-w-0 divide-y overflow-y-auto">
              {files.map(({ fileName, reason }, index) => (
                <li key={index} className="grid gap-0.5 py-2">
                  <span className="font-medium wrap-anywhere">{fileName || t("externalDrop.unnamedFile")}</span>
                  <span className="text-muted-foreground text-xs">{t(`externalDrop.skipReasons.${reason}`)}</span>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>{t("ui:dialog.confirm")}</DialogClose>
            </DialogFooter>
          </DialogContent>
        )
      }
    </Dialog.Root>
  );
}
