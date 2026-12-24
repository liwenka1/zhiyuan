import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileQuestion, AppWindow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chooseApplication } from "@/lib/open-workspace-file";
import { workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";
import { useViewStore } from "@/stores";
import type { Note } from "@/types";
import { ImagePreview } from "./image-preview";

function restoreVolume(media: HTMLMediaElement | null) {
  if (!media) return;
  const { mediaVolume, mediaMuted } = useViewStore.getState();
  if (Number.isFinite(mediaVolume) && mediaVolume >= 0 && mediaVolume <= 1) media.volume = mediaVolume;
  media.muted = mediaMuted === true;
}

function rememberVolume({ volume, muted }: HTMLMediaElement) {
  const state = useViewStore.getState();
  if (state.mediaVolume !== volume || state.mediaMuted !== muted) state.setMediaVolume(volume, muted);
}

export function FileUnavailable({ file, failed = false }: { file: Note; failed?: boolean }) {
  const { t } = useTranslation("note");
  return (
    <div data-file-unavailable className="mx-auto flex max-w-sm flex-col items-center text-center">
      <div className="bg-muted text-muted-foreground mb-4 grid size-14 place-items-center rounded-2xl">
        <FileQuestion className="size-7" />
      </div>
      <h2 className="max-w-full text-base font-medium break-all">{file.fileName ?? file.title}</h2>
      <p role="status" className="text-muted-foreground mt-2 text-sm">
        {t(failed ? "fileView.failed" : "fileView.unsupported")}
      </p>
      <p className="text-muted-foreground mt-1 text-xs">{t(failed ? "fileView.invalid" : "fileView.reason")}</p>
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

export function AttachmentPreview({ file, imageTools }: { file: Note; imageTools?: HTMLElement | null }) {
  const { t } = useTranslation("note");
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const kind = workspaceFileKind(file.id);
  const Player = kind === "audio" ? "audio" : "video";
  const src = file.filePath ? workspaceMediaUrl(file.filePath, file.updatedAt) : "";
  const onError = () => setFailedSource(src);
  return (
    <div
      data-active-note
      data-note-preview
      tabIndex={-1}
      aria-label={file.title}
      className="flex h-full min-w-0 items-center justify-center p-6 outline-none"
    >
      {kind === "archive" || kind === "document" || !kind ? (
        <FileUnavailable file={file} />
      ) : !src || failedSource === src ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("previewFailed")}
        </p>
      ) : kind === "image" ? (
        <ImagePreview src={src} alt={file.title} onError={onError} toolbar={imageTools} />
      ) : (
        <Player
          key={src}
          ref={restoreVolume}
          src={src}
          controls
          aria-label={file.title}
          className="max-h-full max-w-full object-contain"
          onError={onError}
          onVolumeChange={(event) => rememberVolume(event.currentTarget)}
        />
      )}
    </div>
  );
}
