import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SkippedMarkdownFile } from "@shared";
import { describeMarkdownImport } from "@/components/app/markdown-import-details";
import { utilsIpc } from "@/ipc/utils";

interface UseMarkdownFileDropOptions {
  onDropMarkdownFiles: (sourcePaths: string[], skippedFiles: SkippedMarkdownFile[]) => Promise<void> | void;
  onHoverChange?: (hovering: boolean) => void;
}

function isMarkdownFile(file: File) {
  return file.name.toLowerCase().endsWith(".md");
}

function getFileHover(transfer: DataTransfer | null) {
  if (!transfer?.types.includes("Files")) return null;
  if (transfer.files?.length) return Array.from(transfer.files).some(isMarkdownFile) ? "maybeMarkdown" : "other";

  // Native drags usually expose only MIME types until drop. Some systems give .md a generic type.
  const items = Array.from(transfer.items ?? []).filter((item) => item.kind === "file");
  const mayBeMarkdown = items.some(
    ({ type }) => !type || type === "text/plain" || type === "application/octet-stream" || type.endsWith("markdown")
  );
  return !items.length || mayBeMarkdown ? "maybeMarkdown" : "other";
}

function getDroppedPath(file: File) {
  try {
    return utilsIpc.getPathForFile(file);
  } catch {
    return "";
  }
}

export function useMarkdownFileDrop({ onDropMarkdownFiles, onHoverChange }: UseMarkdownFileDropOptions) {
  const { t } = useTranslation("note");
  const [fileHover, setFileHover] = useState<ReturnType<typeof getFileHover>>(null);
  const isFileDropHover = fileHover !== null;
  const [pendingDrops, setPendingDrops] = useState(0);
  const hoveredZone = useRef<HTMLDivElement | null>(null);

  const clearHover = useCallback(() => {
    hoveredZone.current = null;
    setFileHover(null);
  }, []);

  useEffect(() => {
    if (!isFileDropHover) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearHover();
    };
    // A hovered child can disappear before its dragleave bubbles to the drop zone.
    const onDragEnter = (event: DragEvent) => {
      if (hoveredZone.current && !event.composedPath().includes(hoveredZone.current)) clearHover();
    };
    window.addEventListener("dragenter", onDragEnter, true);
    // Native drags suppress pointer movement until they end, even when cancellation omits dragleave.
    window.addEventListener("pointermove", clearHover, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", clearHover);
    return () => {
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("pointermove", clearHover, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", clearHover);
    };
  }, [isFileDropHover, clearHover]);

  const handleDragHover = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    const hover = getFileHover(event.dataTransfer);
    if (!hover) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    hoveredZone.current = event.currentTarget;
    setFileHover(hover);
  }, []);

  const handleDragLeave = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      clearHover();
    },
    [clearHover]
  );

  const handleDropCapture = useCallback(
    async (event: React.DragEvent<HTMLDivElement>) => {
      clearHover();

      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.some(isMarkdownFile)) return;

      // 拿到 Markdown 后先于正文编辑器处理，避免同一次拖放还向当前笔记插入链接。
      event.preventDefault();
      event.stopPropagation();
      setPendingDrops((count) => count + 1);
      const skippedFiles: SkippedMarkdownFile[] = [];
      try {
        const paths: string[] = [];
        for (const file of files) {
          if (!isMarkdownFile(file)) {
            skippedFiles.push({ fileName: file.name, reason: "unsupportedType" });
            continue;
          }
          const path = getDroppedPath(file);
          if (path) paths.push(path);
          else skippedFiles.push({ fileName: file.name, reason: "sourceUnavailable" });
        }
        if (!paths.length) {
          toast.error(t("externalDrop.dropFailed"), { description: describeMarkdownImport(t, skippedFiles) });
          return;
        }
        await onDropMarkdownFiles(paths, skippedFiles);
      } catch {
        toast.error(t("externalDrop.dropFailed"), { description: describeMarkdownImport(t, skippedFiles) });
      } finally {
        setPendingDrops((count) => count - 1);
      }
    },
    [clearHover, onDropMarkdownFiles, t]
  );

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      const skippedFiles = Array.from(event.dataTransfer.files, (file) => ({
        fileName: file.name,
        reason: "unsupportedType" as const
      }));
      toast.error(t("externalDrop.onlyMarkdown"), { description: describeMarkdownImport(t, skippedFiles) });
    },
    [t]
  );

  useEffect(() => {
    onHoverChange?.(isFileDropHover);
  }, [isFileDropHover, onHoverChange]);

  useEffect(() => {
    return () => onHoverChange?.(false);
  }, [onHoverChange]);

  return {
    isFileDropHover,
    isMarkdownDropHover: fileHover === "maybeMarkdown",
    isDropping: pendingDrops > 0,
    dragHandlers: {
      onDragEnter: handleDragHover,
      onDragOver: handleDragHover,
      onDragLeave: handleDragLeave,
      onDropCapture: handleDropCapture,
      onDrop: handleDrop
    }
  };
}
