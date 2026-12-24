import { useState } from "react";
import { lazy, Suspense } from "react";
import { FileLoading, FileUnavailable } from "./file-preview/file-unavailable";
import { workspaceFileKind } from "@shared/workspace-files";
import { workspaceMediaUrl } from "@/lib/local-resource";
import { useViewStore } from "@/stores";
import type { Note } from "@/types";
import { ImagePreview } from "./image-preview";

const DocumentPreview = lazy(() => import("./file-preview/document-preview"));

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

export function AttachmentPreview({ file, imageTools }: { file: Note; imageTools?: HTMLElement | null }) {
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
      className={`flex h-full min-w-0 items-center justify-center outline-none ${kind === "document" ? "" : "p-6"}`}
    >
      {kind === "document" ? (
        <Suspense fallback={<FileLoading />}>
          <DocumentPreview key={file.updatedAt} file={file} tools={imageTools} />
        </Suspense>
      ) : kind === "archive" || kind === "text" || !kind ? (
        <FileUnavailable file={file} failed={!!file.unavailable} />
      ) : !src || failedSource === src ? (
        <FileUnavailable file={file} failed />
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
