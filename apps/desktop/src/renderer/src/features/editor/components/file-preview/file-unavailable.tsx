import { useTranslation } from "react-i18next";
import type { Note } from "@/types";
import { FileQuestion, AppWindow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chooseApplication } from "@/lib/open-workspace-file";
export function FileUnavailable({ file, failed = false }: { file: Note; failed?: boolean }) {
  const { t } = useTranslation("note");
  return (
    <div data-file-unavailable className="mx-auto flex max-w-sm flex-col items-center text-center">
      <div className="bg-muted text-muted-foreground mb-4 grid size-14 place-items-center rounded-2xl">
        <FileQuestion className="size-7" />
      </div>
      <h2 className="max-w-full text-base font-medium break-all">{file.fileName ?? file.title}</h2>
      <p role="status" className="text-muted-foreground mt-2 text-sm">
        {t(failed ? "previewFailed" : "fileView.unsupported")}
      </p>
      <p className="text-muted-foreground mt-1 text-xs">
        {t(file.unavailable ? "fileView.invalidText" : failed ? "fileView.invalid" : "fileView.reason")}
      </p>
      <Button
        className="mt-5"
        disabled={!file.filePath}
        onClick={() => file.filePath && chooseApplication(file.filePath)}
      >
        <AppWindow />
        {t("fileView.choose")}
      </Button>
    </div>
  );
}

export function FileLoading() {
  const { t } = useTranslation("note");
  return (
    <div role="status" className="text-muted-foreground m-auto text-sm">
      {t("fileView.loading")}
    </div>
  );
}
