import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePosition } from "./file-preview/reading-position";
import { usePreviewReady } from "./file-preview/preview-transition";
import { FileUnavailable, PreviewBoundary, RetryPreview } from "./file-preview/file-unavailable";
import DocumentPreview from "./file-preview/document-preview";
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

type Props = { file: Note; fileTools?: HTMLElement | null };

export function AttachmentPreview(props: Props) {
  const [attempt, retry] = useState(0);
  return (
    <RetryPreview value={() => retry((n) => n + 1)}>
      <Attachment key={attempt} {...props} />
    </RetryPreview>
  );
}

function Attachment({ file, fileTools }: Props) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const kind = workspaceFileKind(file.id);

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
        <PreviewBoundary key={file.updatedAt} file={file}>
          <DocumentPreview file={file} tools={fileTools} />
        </PreviewBoundary>
      ) : kind === "archive" || kind === "text" || !kind ? (
        <FileUnavailable file={file} failed={!!file.unavailable} />
      ) : !src || failedSource === src ? (
        <FileUnavailable file={file} failed />
      ) : kind === "image" ? (
        <ImagePreview src={src} alt={file.title} onError={onError} toolbar={fileTools} />
      ) : (
        <MediaPreview key={src} audio={kind === "audio"} src={src} onError={onError} title={file.title} />
      )}
    </div>
  );
}

function MediaPreview({
  src,
  title,
  audio,
  onError
}: {
  src: string;
  title: string;
  audio: boolean;
  onError: () => void;
}) {
  const place = usePosition();
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLMediaElement | null>(null);
  usePreviewReady(ready);
  const Player = audio ? "audio" : "video";
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(onError, 20000);
    return () => clearTimeout(timer);
  }, [ready, onError]);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && el.readyState >= 1 && !el.seeking) place?.set("media", el.ended ? 0 : el.currentTime);
    };
  }, [place]);
  return (
    <Player
      ref={(node) => {
        ref.current = node;
        restoreVolume(node);
      }}
      src={src}
      controls
      preload="auto"
      aria-label={title}
      className="max-h-full max-w-full object-contain"
      style={ready ? undefined : { visibility: "hidden" }}
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        const time = place?.get("media");
        if (time && time < el.duration) el.currentTime = time;
      }}
      onLoadedData={(event) => {
        if (!event.currentTarget.seeking) setReady(true);
      }}
      onSeeked={() => setReady(true)}
      onError={onError}
      onVolumeChange={(event) => rememberVolume(event.currentTarget)}
    />
  );
}
