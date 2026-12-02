import { Dialog } from "@base-ui/react/dialog";
import type { TFunction } from "i18next";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { RenamedMarkdownFile, SkippedMarkdownFile } from "@shared";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface ImportDetails {
  skippedFiles: readonly SkippedMarkdownFile[];
  renamedFiles: readonly RenamedMarkdownFile[];
}

export interface ImportedNoteChoice {
  id: string;
  savedPath: string;
  available: boolean;
}

interface ImportNotePicker {
  notes: readonly ImportedNoteChoice[];
  onChoose: (note: ImportedNoteChoice) => void;
}

const details = Dialog.createHandle<ImportDetails | ImportNotePicker>();

export function chooseImportedNote(notes: readonly ImportedNoteChoice[], onChoose: ImportNotePicker["onChoose"]) {
  details.openWithPayload({ notes, onChoose });
}

export function describeMarkdownImport(
  t: TFunction<"note">,
  skippedFiles: readonly SkippedMarkdownFile[],
  renamedFiles: readonly RenamedMarkdownFile[] = []
) {
  const count = skippedFiles.length + renamedFiles.length;
  if (!count) return undefined;
  if (count === 1) {
    if (renamedFiles.length) {
      const { originalName, savedName } = renamedFiles[0];
      return `${originalName} · ${t("externalDrop.savedAs", { savedName })}`;
    }
    const { fileName, reason } = skippedFiles[0];
    return `${fileName || t("externalDrop.unnamedFile")} · ${t(`externalDrop.skipReasons.${reason}`)}`;
  }

  let label = t("externalDrop.viewImportDetails");
  if (!skippedFiles.length) label = t("externalDrop.viewRenamed", { count });
  if (!renamedFiles.length) label = t("externalDrop.viewSkipped", { count });
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="text-foreground cursor-pointer rounded-sm underline underline-offset-2 focus-visible:outline-2"
      onClick={(event) => {
        event.currentTarget.blur();
        details.openWithPayload({ skippedFiles, renamedFiles });
      }}
    >
      {label}
    </button>
  );
}

function ImportDetailsContent({ renamedFiles, skippedFiles }: ImportDetails) {
  const { t } = useTranslation("note");
  const groups = [
    {
      title: t("externalDrop.renamedTitle", { count: renamedFiles.length }),
      files: renamedFiles.map(({ originalName, savedName }) => ({
        name: originalName,
        detail: t("externalDrop.savedAs", { savedName })
      }))
    },
    {
      title: t("externalDrop.skippedTitle", { count: skippedFiles.length }),
      files: skippedFiles.map(({ fileName, reason }) => ({
        name: fileName || t("externalDrop.unnamedFile"),
        detail: t(`externalDrop.skipReasons.${reason}`)
      }))
    }
  ].filter((group) => group.files.length > 0);

  return (
    <DialogContent showCloseButton={false} className="gap-4">
      <DialogHeader>
        <DialogTitle>{groups.length === 1 ? groups[0].title : t("externalDrop.importDetailsTitle")}</DialogTitle>
      </DialogHeader>
      <div tabIndex={0} className="max-h-[55vh] min-w-0 space-y-4 overflow-y-auto">
        {groups.map(({ title, files }) => (
          <section key={title}>
            {groups.length > 1 && <h3 className="text-sm font-semibold">{title}</h3>}
            <ul className="divide-divider divide-y">
              {files.map(({ name, detail }, index) => (
                <li key={index} className="grid gap-0.5 py-2">
                  <span className="font-medium wrap-anywhere">{name}</span>
                  <span className="text-muted-foreground text-xs wrap-anywhere">{detail}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>{t("ui:dialog.confirm")}</DialogClose>
      </DialogFooter>
    </DialogContent>
  );
}

function ImportNotePickerContent({ notes, onChoose }: ImportNotePicker) {
  const { t } = useTranslation("note");
  return (
    <DialogContent showCloseButton={false} className="gap-4">
      <DialogHeader>
        <DialogTitle>{t("externalDrop.chooseNoteTitle", { count: notes.length })}</DialogTitle>
      </DialogHeader>
      <ul className="max-h-[55vh] min-w-0 space-y-1 overflow-y-auto p-1">
        {notes.map((note) => (
          <li key={note.id}>
            <DialogClose
              disabled={!note.available}
              render={<Button variant="ghost" />}
              className="h-auto w-full justify-start py-2 text-left whitespace-normal"
              onClick={() => onChoose(note)}
            >
              <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">
                {note.id.slice(note.id.lastIndexOf("/") + 1)}
              </span>
              {!note.available && (
                <span className="text-muted-foreground text-xs">{t("externalDrop.unavailableInPicker")}</span>
              )}
            </DialogClose>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>{t("ui:dialog.cancel")}</DialogClose>
      </DialogFooter>
    </DialogContent>
  );
}

export function MarkdownImportDetailsDialog() {
  const afterClose = useRef<(() => void) | null>(null);
  return (
    <Dialog.Root
      handle={details}
      onOpenChange={(open) => {
        if (open) afterClose.current = null;
      }}
      onOpenChangeComplete={(open) => {
        if (open) return;
        const openNote = afterClose.current;
        afterClose.current = null;
        openNote?.();
      }}
    >
      {({ payload }) => {
        if (!payload) return null;
        if ("notes" in payload) {
          return (
            <ImportNotePickerContent
              notes={payload.notes}
              onChoose={(note) => {
                // Let the dialog release keyboard focus before moving it into the opened note.
                afterClose.current = () => payload.onChoose(note);
              }}
            />
          );
        }
        return <ImportDetailsContent {...payload} />;
      }}
    </Dialog.Root>
  );
}
