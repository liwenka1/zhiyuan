import { useState, useEffect, useCallback, type ReactNode } from "react";
import { FolderOpen, FileText, CircleHelp, Library, GitBranch, History } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { DropHoverMask } from "@/components/app";
import { Logo } from "@/components/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger, PopoverTitle } from "@/components/ui/popover";
import { useWorkspaceStore } from "@/stores";
import { useMarkdownFileDrop } from "@/hooks";
import { workspaceIpc } from "@/ipc";

export function WelcomePage({ settingsButton }: { settingsButton: ReactNode }) {
  const { t } = useTranslation("common");
  const { t: tEditor } = useTranslation("editor");
  const setWorkspacePath = useWorkspaceStore((state) => state.setWorkspacePath);
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>([]);

  useEffect(() => {
    workspaceIpc
      .getRecent()
      .then(setRecentWorkspaces)
      .catch(() => {});
  }, []);

  const openResolvedFile = useCallback(
    ({ filePath, workspacePath }: { filePath: string; workspacePath: string }) =>
      setWorkspacePath(workspacePath, filePath),
    [setWorkspacePath]
  );

  const { isFileDropHover, dragHandlers } = useMarkdownFileDrop({
    onDropMarkdownFiles: async (sourcePaths) => {
      const filePath = sourcePaths[0];
      if (!filePath) return;

      const approved = await workspaceIpc.approveDroppedFile(filePath);
      if (approved) await openResolvedFile(approved);
    }
  });

  const handleOpenFolder = async () => {
    try {
      const selectedPath = await workspaceIpc.select({
        title: t("workspace.selectFolder"),
        buttonLabel: t("workspace.selectButton")
      });

      // null = 用户取消或已跳转到已有窗口
      if (!selectedPath) return;

      setWorkspacePath(selectedPath);
    } catch {
      toast.error(t("welcome.openFolderFailed"));
    }
  };

  const handleOpenFile = async () => {
    try {
      const result = await workspaceIpc.openFile({
        title: t("welcome.openFile"),
        buttonLabel: t("workspace.selectButton")
      });

      // null = 用户取消或已跳转到已有窗口
      if (!result) return;

      await openResolvedFile(result);
    } catch {
      toast.error(t("welcome.openFileFailed"));
    }
  };

  const handleOpenRecent = async (workspacePath: string) => {
    try {
      setWorkspacePath(workspacePath);
    } catch {
      toast.error(t("welcome.openFolderFailed"));
    }
  };

  const getFolderName = (fullPath: string) => {
    return fullPath.split(/[\\/]/).pop() || fullPath;
  };

  return (
    <div className="bg-background relative flex h-full w-full flex-col" {...dragHandlers}>
      <DropHoverMask visible={isFileDropHover} bottomGapPx={0} />

      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto py-5 select-none">
        <div className="relative my-auto flex w-full max-w-sm shrink-0 flex-col items-center">
          {isFileDropHover && (
            <div className="border-primary/30 bg-background/85 text-primary pointer-events-none absolute inset-x-0 -top-6 z-10 rounded-lg border px-3 py-2 text-center text-sm backdrop-blur-sm">
              {t("welcome.openFile")}
            </div>
          )}
          {/* Logo */}
          <motion.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          >
            <Logo className="text-foreground h-16 w-16 opacity-[0.12]" />
          </motion.div>

          {/* App 名称 */}
          <motion.h1
            className="text-foreground mt-5 text-2xl font-light tracking-wide"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.08 }}
          >
            {tEditor("appName")}
          </motion.h1>

          {/* 副标题 */}
          <motion.p
            className="text-muted-foreground mt-2 text-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3, delay: 0.14 }}
          >
            {t("welcome.subtitle")}
          </motion.p>

          {/* 操作按钮 */}
          <motion.div
            className="mt-8 flex w-full flex-col gap-2.5"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.2 }}
          >
            <Button
              variant="outline"
              size="default"
              type="button"
              onClick={handleOpenFolder}
              className="h-auto w-full justify-center gap-2 rounded-lg px-5 py-2.5"
            >
              <FolderOpen className="text-muted-foreground h-4 w-4" />
              <span className="text-foreground/90 text-sm font-medium">{t("welcome.openFolder")}</span>
            </Button>

            <Button
              variant="outline"
              size="default"
              type="button"
              onClick={handleOpenFile}
              className="h-auto w-full justify-center gap-2 rounded-lg px-5 py-2.5"
            >
              <FileText className="text-muted-foreground h-4 w-4" />
              <span className="text-foreground/90 text-sm font-medium">{t("welcome.openFile")}</span>
            </Button>
          </motion.div>

          {/* 最近打开列表 */}
          {recentWorkspaces.length > 0 && (
            <motion.div
              className="mt-6 w-full"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, delay: 0.3 }}
            >
              <ScrollArea viewportClassName="max-h-52">
                <div className="space-y-0.5">
                  {recentWorkspaces.map((workspace) => (
                    <Button
                      variant="ghost"
                      size="default"
                      type="button"
                      key={workspace}
                      aria-label={workspace}
                      onClick={() => handleOpenRecent(workspace)}
                      className="group h-auto w-full justify-start gap-3 rounded-lg px-3 py-2 text-left"
                    >
                      <FolderOpen className="text-muted-foreground/30 group-hover:text-muted-foreground/60 h-4 w-4 shrink-0 transition-colors" />
                      <div className="min-w-0 flex-1">
                        <div className="text-foreground/70 group-hover:text-foreground truncate text-sm transition-colors">
                          {getFolderName(workspace)}
                        </div>
                        <div className="text-muted-foreground truncate text-xs">{workspace}</div>
                      </div>
                    </Button>
                  ))}
                </div>
              </ScrollArea>
            </motion.div>
          )}
        </div>
      </div>
      <motion.div
        className="flex shrink-0 items-center justify-center pb-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, delay: 0.4 }}
      >
        {settingsButton}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="text-muted-foreground" data-workspace-guide>
              <CircleHelp />
              {t("welcome.guide")}
            </Button>
          </PopoverTrigger>
          <PopoverContent data-workspace-help side="top" className="max-h-[80vh] w-88 max-w-[90vw] overflow-auto">
            <PopoverTitle>{t("welcome.guide")}</PopoverTitle>
            {(
              [
                [FolderOpen, "files"],
                [Library, "library"],
                [History, "history"],
                [GitBranch, "git"]
              ] as const
            ).map(([Icon, key]) => (
              <div key={key} className="flex gap-3">
                <Icon aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">{t(`welcome.help.${key}.label`)}</p>
                  <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                    {t(`welcome.help.${key}.body`)}
                  </p>
                </div>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      </motion.div>
    </div>
  );
}
