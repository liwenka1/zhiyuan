import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { utilsIpc } from "@/ipc/utils";

interface UseMarkdownFileDropOptions {
  onDropMarkdownFiles: (sourcePaths: string[], skippedCount: number) => Promise<void> | void;
  onHoverChange?: (hovering: boolean) => void;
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
      const markdownFiles = files.filter((file) => file.name.toLowerCase().endsWith(".md"));
      if (markdownFiles.length === 0) return;

      // 拿到 Markdown 后先于正文编辑器处理，避免同一次拖放还向当前笔记插入链接。
      event.preventDefault();
      event.stopPropagation();
      setPendingDrops((count) => count + 1);
      try {
        const paths = markdownFiles.map((file) => utilsIpc.getPathForFile(file)).filter(Boolean);
        if (!paths.length) {
          toast.error(t("externalDrop.dropFailed"));
          return;
        }
        await onDropMarkdownFiles(paths, files.length - paths.length);
      } catch {
        toast.error(t("externalDrop.dropFailed"));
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
      toast.error(t("externalDrop.onlyMarkdown"));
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
