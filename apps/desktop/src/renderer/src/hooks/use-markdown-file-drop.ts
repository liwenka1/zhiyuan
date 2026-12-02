import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SkippedMarkdownFile } from "@shared";
import { describeSkippedMarkdownFiles } from "@/components/app/markdown-import-details";
import { utilsIpc } from "@/ipc/utils";

interface UseMarkdownFileDropOptions {
  onDropMarkdownFiles: (sourcePaths: string[], skippedFiles: SkippedMarkdownFile[]) => Promise<void> | void;
  onHoverChange?: (hovering: boolean) => void;
}

function isMarkdownFile(file: File) {
  return file.name.toLowerCase().endsWith(".md");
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
  const [isFileDropHover, setIsFileDropHover] = useState(false);
  const [pendingDrops, setPendingDrops] = useState(0);
  const fileDragDepthRef = useRef(0);

  const isFileDragEvent = useCallback((event: DragEvent): boolean => {
    return event.dataTransfer?.types?.includes("Files") ?? false;
  }, []);

  const handleDragEnter = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (!isFileDragEvent(event.nativeEvent)) return;
      event.preventDefault();
      fileDragDepthRef.current += 1;
      setIsFileDropHover(true);
    },
    [isFileDragEvent]
  );

  const handleDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (!isFileDragEvent(event.nativeEvent)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!isFileDropHover) {
        setIsFileDropHover(true);
      }
    },
    [isFileDragEvent, isFileDropHover]
  );

  const handleDragLeave = useCallback((_event: React.DragEvent<HTMLDivElement>) => {
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    if (fileDragDepthRef.current === 0) {
      setIsFileDropHover(false);
    }
  }, []);

  const handleDropCapture = useCallback(
    async (event: React.DragEvent<HTMLDivElement>) => {
      fileDragDepthRef.current = 0;
      setIsFileDropHover(false);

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
          toast.error(t("externalDrop.dropFailed"), { description: describeSkippedMarkdownFiles(skippedFiles, t) });
          return;
        }
        await onDropMarkdownFiles(paths, skippedFiles);
      } catch {
        toast.error(t("externalDrop.dropFailed"), { description: describeSkippedMarkdownFiles(skippedFiles, t) });
      } finally {
        setPendingDrops((count) => count - 1);
      }
    },
    [onDropMarkdownFiles, t]
  );

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      const skippedFiles = Array.from(event.dataTransfer.files, (file) => ({
        fileName: file.name,
        reason: "unsupportedType" as const
      }));
      toast.error(t("externalDrop.onlyMarkdown"), { description: describeSkippedMarkdownFiles(skippedFiles, t) });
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
    isDropping: pendingDrops > 0,
    dragHandlers: {
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDropCapture: handleDropCapture,
      onDrop: handleDrop
    }
  };
}
