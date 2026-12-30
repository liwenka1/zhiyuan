import { Component, createContext, useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { workspaceFileKind } from "@shared/workspace-files";
import type { Note } from "@/types";
import { FileQuestion, AppWindow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DelayedProgress } from "@/components/ui/delayed-progress";
import { chooseApplication } from "@/lib/open-workspace-file";
import { usePreviewReady } from "./preview-transition";

export function FileLoading() {
  const { t } = useTranslation("note");
  return <DelayedProgress label={t("fileView.loading")} edge />;
}

// A failed chunk load or malformed source must not unmount other open drafts.
export class PreviewBoundary extends Component<{ file: Note; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="flex h-full w-full items-center justify-center px-5">
        <FileUnavailable file={this.props.file} failed />
      </div>
    ) : (
      this.props.children
    );
  }
}

export const RetryPreview = createContext<(() => void) | null>(null);

export function FileUnavailable({ file, failed = false }: { file: Note; failed?: boolean | "password" | "large" }) {
  const retry = useContext(RetryPreview);
  const kind = workspaceFileKind(file.id);
  const media = kind === "video" || kind === "audio";
  const reason = file.unavailable
    ? "fileView.invalidText"
    : !failed
      ? "fileView.reason"
      : failed === "password"
        ? "fileView.password"
        : failed === "large"
          ? "fileView.large"
          : media
            ? "fileView.codec"
            : "fileView.invalid";
  usePreviewReady();
  const { t } = useTranslation("note");
  return (
    <div
      data-file-unavailable
      className="mx-auto flex max-h-full max-w-sm flex-col items-center overflow-y-auto px-3 py-2 text-center"
    >
      <div className="bg-muted text-muted-foreground mb-4 grid size-14 place-items-center rounded-2xl">
        <FileQuestion className="size-7" />
      </div>
      <h2 className="max-w-full text-base font-medium break-all">{file.fileName ?? file.title}</h2>
      <p role="status" className="text-muted-foreground mt-2 text-sm">
        {t(failed ? "previewFailed" : "fileView.unsupported")}
      </p>
      <p className="text-muted-foreground mt-1 text-xs">{t(reason)}</p>
      <div className="mt-4 flex items-center justify-center gap-2">
        {failed === true && !file.unavailable && retry && (
          <Button variant="outline" onClick={retry}>
            {t("fileView.retry")}
          </Button>
        )}
        <Button disabled={!file.filePath} onClick={() => file.filePath && chooseApplication(file.filePath)}>
          <AppWindow />
          {t("fileView.choose")}
        </Button>
      </div>
    </div>
  );
}
