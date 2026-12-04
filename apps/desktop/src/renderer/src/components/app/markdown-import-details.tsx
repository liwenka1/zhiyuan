import { Dialog } from "@base-ui/react/dialog";
import type { TFunction } from "i18next";
import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { RenamedMarkdownFile, SkippedMarkdownFile, UnavailableImportImage } from "@shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { normalizeSearchText } from "./workspace-search-matches";

interface ImportDetails {
  skippedFiles: readonly SkippedMarkdownFile[];
  renamedFiles: readonly RenamedMarkdownFile[];
  unavailableImages: readonly UnavailableImportImage[];
}

export interface ImportedNoteChoice {
  id: string;
  savedPath: string;
  savedName: string;
  originalName?: string;
  available: boolean;
}

interface ImportNotePicker {
  notes: readonly ImportedNoteChoice[];
  onChoose: (note: ImportedNoteChoice) => void;
  mode: "imported" | "existing";
}

const details = Dialog.createHandle<ImportDetails | ImportNotePicker>();

export function chooseImportedNote(
  notes: readonly ImportedNoteChoice[],
  onChoose: ImportNotePicker["onChoose"],
  mode: ImportNotePicker["mode"] = "imported"
) {
  details.openWithPayload({ notes, onChoose, mode });
}

export function describeMarkdownImport(
  t: TFunction<"note">,
  skippedFiles: readonly SkippedMarkdownFile[],
  renamedFiles: readonly RenamedMarkdownFile[] = [],
  unavailableImages: readonly UnavailableImportImage[] = []
) {
  const count = skippedFiles.length + renamedFiles.length + unavailableImages.length;
  if (!count) return undefined;
  if (count === 1) {
    if (unavailableImages.length) return t("externalDrop.imageUnavailable", { ...unavailableImages[0] });
    if (renamedFiles.length) {
      const { originalName, savedName } = renamedFiles[0];
      return `${originalName} · ${t("externalDrop.savedAs", { savedName })}`;
    }
    const { fileName, reason } = skippedFiles[0];
    return `${fileName || t("externalDrop.unnamedFile")} · ${t(`externalDrop.skipReasons.${reason}`)}`;
  }

  let label = t("externalDrop.viewImportDetails");
  if (unavailableImages.length) label = t("externalDrop.viewUnavailableImages", { count: unavailableImages.length });
  else if (!skippedFiles.length) label = t("externalDrop.viewRenamed", { count });
  else if (!renamedFiles.length) label = t("externalDrop.viewSkipped", { count });
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="text-foreground cursor-pointer rounded-sm underline underline-offset-2 focus-visible:outline-2"
      onClick={(event) => {
        event.currentTarget.blur();
        details.openWithPayload({ skippedFiles, renamedFiles, unavailableImages });
      }}
    >
      {label}
    </button>
  );
}

function ImportDetailsContent({ renamedFiles, skippedFiles, unavailableImages }: ImportDetails) {
  const { t } = useTranslation("note");
  const groups = [
    {
      title: t("externalDrop.unavailableImagesTitle", { count: unavailableImages.length }),
      files: unavailableImages.map(({ noteName, imagePath }) => ({ name: imagePath, detail: noteName }))
    },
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

function ImportNotePickerContent({ notes, onChoose, mode }: ImportNotePicker) {
  const { t } = useTranslation("note");
  const [filter, setFilter] = useState({ notes, text: "" });
  const composing = useRef(false);
  // A newer receipt can replace the list during the previous dialog's closing animation.
  const query = filter.notes === notes ? filter.text : "";
  const normalizedQuery = normalizeSearchText(query.trim());
  const pathQuery = normalizedQuery.replaceAll("\\", "/");
  const filterLabel = t(mode === "existing" ? "externalDrop.filterExistingNotes" : "externalDrop.filterNotes");
  const matches = normalizedQuery
    ? notes.filter(({ id, savedName, originalName }) => {
        if (mode === "existing") {
          const relativePath = normalizeSearchText(id);
          return (
            relativePath.includes(normalizedQuery) ||
            (pathQuery !== normalizedQuery && relativePath.includes(pathQuery))
          );
        }
        return (
          normalizeSearchText(savedName).includes(normalizedQuery) ||
          (originalName && normalizeSearchText(originalName).includes(normalizedQuery))
        );
      })
    : notes;

  const handleFilterKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Enter" && !event.repeat && matches.length === 1 && matches[0].available) {
      event.preventDefault();
      onChoose(matches[0]);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("externalDrop.chooseNoteTitle", { count: matches.length })}</DialogTitle>
      </DialogHeader>
      <Input
        type="search"
        aria-label={filterLabel}
        placeholder={filterLabel}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setFilter({ notes, text: event.target.value })}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDownCapture={handleFilterKey}
      />
      {matches.length ? (
        <ul className="max-h-[55vh] min-w-0 space-y-1 overflow-y-auto p-1">
          {matches.map((note) => (
            <li key={note.id}>
              <Button
                disabled={!note.available}
                variant="ghost"
                className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                onClick={() => onChoose(note)}
              >
                <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">
                  {mode === "existing" ? note.id : note.savedName}
                </span>
                {!note.available && (
                  <span className="text-muted-foreground text-xs">{t("externalDrop.unavailableInPicker")}</span>
                )}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="text-muted-foreground py-3 text-center text-sm">
          {t("externalDrop.noMatchingNotes")}
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>{t("ui:dialog.cancel")}</DialogClose>
      </DialogFooter>
    </>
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
            <DialogContent showCloseButton={false} className="gap-4">
              <ImportNotePickerContent
                key={payload.mode}
                mode={payload.mode}
                notes={payload.notes}
                onChoose={(note) => {
                  // Let the dialog release keyboard focus before moving it into the opened note.
                  afterClose.current = () => payload.onChoose(note);
                  details.close();
                }}
              />
            </DialogContent>
          );
        }
        return <ImportDetailsContent {...payload} />;
      }}
    </Dialog.Root>
  );
}
