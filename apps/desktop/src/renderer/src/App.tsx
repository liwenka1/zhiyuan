import { ActionHint } from "@/components/app/action-hint";
import { openWorkspaceFile } from "@/lib/open-workspace-file";
import { Fragment, useEffect, useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import type { WorkspaceMode } from "@/layouts/workspace-slots";
import { BookOpen, Files, GitBranch, Workflow, Settings } from "lucide-react";
import { GitWorkspace } from "@/features/git/git-workspace";
import { useTranslation } from "react-i18next";
import { NoteWorkspace } from "@/features/note-workspace";
import { useOpenImportedNote } from "@/features/note-workspace/hooks/use-open-imported-note";
import { WelcomePage } from "@/features/welcome";
import {
  useThemeStore,
  useViewStore,
  useWorkspaceStore,
  useFolderStore,
  useNoteStore,
  useExportThemeStore,
  useExportLayoutStore,
  useShortcutsStore
} from "@/stores";
import { Toaster } from "@/components/ui/sonner";
import { IconButton } from "@/components/ui/button";
import { PresentationView } from "@/features/editor";
import { workspaceIpc } from "@/ipc";
import { isMenuOrDialogTarget, useShortcutDispatcher } from "@/hooks/use-shortcut-dispatcher";
import { useWindowClose } from "@/hooks/use-window-close";
import { SaveConflictDialog } from "@/components/app/save-conflict-dialog";
import { MarkdownImportDetailsDialog } from "@/components/app/markdown-import-details";
import { SettingsPage, TitleBar } from "@/components/app";
import { parentFolderId } from "@/lib/workspace-paths";
import { requestWorkspaceMatch } from "@/features/editor/hooks/use-workspace-match";
import { useReviewIndicator } from "@/features/collaboration/entry";
import { CollaborationDialog } from "@/features/collaboration/dialog";
import { TerminalToggle } from "@/features/terminal/components/terminal-toggle";
import { WorkspaceSearch } from "@/components/app/workspace-search";
import { isEditingBlocked, useOperationStore } from "@/stores/note-store/operation-guard";
import type { ShortcutId } from "@shared";

const WELCOME_SHORTCUTS: ReadonlySet<ShortcutId> = new Set(["openSettings"]);
const SHARED_SHORTCUTS: ReadonlySet<ShortcutId> = new Set([
  "openSettings",
  "toggleNoteSearch",
  "toggleFolderSidebar",
  "toggleTerminal"
]);

interface SettingsSession {
  returnFocusTo: HTMLElement | null;
}

function App(): React.JSX.Element | null {
  useWindowClose();
  const { t, i18n } = useTranslation("common");
  const { unread, pending } = useReviewIndicator();
  const themeReady = useThemeStore((state) => state.ready);
  const initTheme = useThemeStore((state) => state.initTheme);
  const cleanup = useThemeStore((state) => state.cleanup);
  const isPresentationMode = useViewStore((state) => state.isPresentationMode);
  const revealFolder = useFolderStore((state) => state.revealFolder);
  const workspacePath = useWorkspaceStore((state) => state.workspacePath);
  const revision = useWorkspaceStore((state) => state.revision);
  const isWorkspaceLoading = useWorkspaceStore((state) => state.isLoading);
  const [view, setView] = useState<{ revision: number; mode: WorkspaceMode }>();
  const mode = !isWorkspaceLoading && view?.revision === revision ? view.mode : "files";
  const inSecondaryView = mode !== "files";
  const isOperationPending = useOperationStore((state) => state.fileOperationCount > 0 || state.closeRequestCount > 0);
  const setWorkspacePath = useWorkspaceStore((state) => state.setWorkspacePath);
  const receivedExternalOpen = useRef(false);
  const [showPresentation, setShowPresentation] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [settingsSession, setSettingsSession] = useState<SettingsSession | null>(null);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const activeSettingsSession = useRef<SettingsSession | null>(null);
  const settingsOpen = settingsSession !== null;

  const dismissSettings = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-settings-page]")) active.blur();
    const returnTarget = activeSettingsSession.current?.returnFocusTo;
    activeSettingsSession.current = null;
    setSettingsSession(null);
    return returnTarget;
  }, []);

  const closeSettings = useCallback(() => {
    const returnTarget = dismissSettings();
    requestAnimationFrame(() => {
      if (activeSettingsSession.current) return;
      if (returnTarget?.isConnected && returnTarget !== document.body && !returnTarget.closest("[inert]")) {
        returnTarget.focus({ preventScroll: true });
      } else {
        const settingsToggle = document.querySelector<HTMLElement>("[data-settings-toggle]:enabled");
        const fallback =
          settingsToggle && !settingsToggle.closest("[inert]")
            ? settingsToggle
            : document.querySelector<HTMLElement>('button[aria-controls="workspace-folders"]');
        fallback?.focus({ preventScroll: true });
      }
    });
  }, [dismissSettings]);

  const selectMode = useCallback(
    (next: WorkspaceMode) => {
      dismissSettings();
      setView({ revision, mode: next });
    },
    [dismissSettings, revision]
  );

  const showReview = useCallback(() => {
    // A task or a notification can open history while the sidebar is collapsed.
    useViewStore.getState().setShowFolderSidebar(true);
    selectMode("history");
  }, [selectMode]);

  const returnToFiles = useCallback(() => {
    if (activeSettingsSession.current) return;
    selectMode("files");
    requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>(
          "[data-workspace-mode=files] aside:not([inert]) [data-files-toggle]:enabled"
        ) ??
        document.querySelector<HTMLElement>('[data-workspace-mode=files] button[aria-controls="workspace-folders"]')
      )?.focus({ preventScroll: true })
    );
  }, [selectMode]);

  const toggleSettings = () => {
    if (activeSettingsSession.current) {
      closeSettings();
      return;
    }
    const session: SettingsSession = {
      returnFocusTo: document.activeElement instanceof HTMLElement ? document.activeElement : null
    };
    activeSettingsSession.current = session;
    setSettingsSession(session);
  };

  const openNote = useCallback(
    (noteId: string, sessionToDismiss = settingsSession, onOpened?: () => void) => {
      if (useWorkspaceStore.getState().isLoading || isEditingBlocked()) return false;
      return openWorkspaceFile(noteId, () => {
        // Automatic opens retain the settings session in which the import started.
        if (sessionToDismiss && activeSettingsSession.current === sessionToDismiss) dismissSettings();
        onOpened?.();
      });
    },
    [dismissSettings, settingsSession]
  );

  const openAndFocusNote = useCallback(
    (noteId: string, onOpened?: () => void) => {
      const previousNote = document.activeElement?.closest("[data-active-note]");
      if (useViewStore.getState().isPresentationMode) return false;
      return openNote(noteId, activeSettingsSession.current, () => {
        onOpened?.();
        window.dispatchEvent(new Event("app:clear-note-selection"));
        const previousFocus = document.activeElement;
        requestAnimationFrame(() => {
          if (useNoteStore.getState().selectedNoteId !== noteId) return;
          const note = document.querySelector<HTMLElement>("[data-active-note]");
          // Hiding the previously focused note returns focus to the document body.
          const focusLeftPreviousNote =
            document.activeElement === document.body && previousNote && previousNote !== note;
          if (document.activeElement !== previousFocus && !focusLeftPreviousNote) return;
          // An asynchronous file open can finish after the user has started another search.
          if (
            previousFocus instanceof HTMLInputElement &&
            previousFocus.matches('[role="combobox"]') &&
            previousFocus.value
          )
            return;
          const switching = document.querySelector<HTMLElement>("[data-preview-switch]");
          if (switching) {
            switching.focus({ preventScroll: true });
            return;
          }
          const editor = note?.querySelector<HTMLElement>(".cm-content");
          const view = useViewStore.getState();
          const editorCollapsed =
            view.isSplitMode() && editor?.closest('[data-slot="resizable-panel"]')?.clientWidth === 0;
          const destination =
            !editor ||
            note?.hasAttribute("data-source-preview") ||
            (!note?.hasAttribute("data-source-file") && (view.isPreviewMode() || editorCollapsed))
              ? (note?.querySelector<HTMLElement>("[data-note-preview]") ?? note)
              : editor;
          destination?.focus({ preventScroll: true });
        });
      });
    },
    [openNote]
  );
  const openImportedNote = useOpenImportedNote(openAndFocusNote);

  // 打开文件夹（菜单触发）
  const handleMenuOpenFolder = useCallback(async () => {
    try {
      const selectedPath = await workspaceIpc.select();
      if (!selectedPath) return;

      await setWorkspacePath(selectedPath);
      if (useWorkspaceStore.getState().workspacePath === selectedPath) dismissSettings();
    } catch {
      /* 静默处理 */
    }
  }, [dismissSettings, setWorkspacePath]);

  // 打开文件（菜单触发）
  const handleMenuOpenFile = useCallback(async () => {
    try {
      const result = await workspaceIpc.openFile();
      if (!result) return;

      await setWorkspacePath(result.workspacePath, result.filePath);
      if (useWorkspaceStore.getState().workspacePath === result.workspacePath) selectMode("files");
    } catch {
      /* 静默处理 */
    }
  }, [selectMode, setWorkspacePath]);

  const handleExternalOpen = useCallback(
    async (payload: { workspacePath: string; filePath?: string }) => {
      receivedExternalOpen.current = true;
      try {
        await setWorkspacePath(payload.workspacePath, payload.filePath);
        // A draft owner can refuse the switch. Keep the exact view and edit focus on cancellation.
        if (useWorkspaceStore.getState().workspacePath !== payload.workspacePath) return;
        if (payload.filePath) selectMode("files");
        else dismissSettings();
      } catch {
        /* 静默处理 */
      }
    },
    [dismissSettings, selectMode, setWorkspacePath]
  );

  const initExportTheme = useExportThemeStore((state) => state.initExportTheme);
  const initExportLayout = useExportLayoutStore((state) => state.initExportLayout);

  // 初始化主题，组件卸载时清理监听器
  useEffect(() => {
    initTheme();
    return () => {
      cleanup();
    };
  }, [initTheme, cleanup]);

  // 初始化导出主题（独立 effect，避免触发 initTheme 的 cleanup 重跑）
  useEffect(() => {
    initExportTheme();
  }, [initExportTheme]);

  // 初始化导出布局配置（数据模型预热，暂不影响现有导出行为）
  useEffect(() => {
    initExportLayout();
  }, [initExportLayout]);

  const loadShortcuts = useShortcutsStore((state) => state.load);
  const subscribeToShortcutChanges = useShortcutsStore((state) => state.subscribeToChanges);

  useEffect(() => {
    const unsubscribe = subscribeToShortcutChanges();
    void loadShortcuts();
    return unsubscribe;
  }, [loadShortcuts, subscribeToShortcutChanges]);

  // 监听菜单「打开文件夹/文件」事件（macOS 原生菜单 + Windows 自定义菜单栏）
  useEffect(() => {
    const unsubFolder = workspaceIpc.onMenuOpenFolder(handleMenuOpenFolder);
    const unsubFile = workspaceIpc.onMenuOpenFile(handleMenuOpenFile);
    const unsubExternal = workspaceIpc.onExternalOpen(handleExternalOpen);

    // Windows 自定义菜单栏通过 DOM 事件触发
    const onDomOpenFolder = () => handleMenuOpenFolder();
    const onDomOpenFile = () => handleMenuOpenFile();
    window.addEventListener("app:menu-open-folder", onDomOpenFolder);
    window.addEventListener("app:menu-open-file", onDomOpenFile);

    return () => {
      unsubFolder();
      unsubFile();
      unsubExternal();
      window.removeEventListener("app:menu-open-folder", onDomOpenFolder);
      window.removeEventListener("app:menu-open-file", onDomOpenFile);
    };
  }, [handleMenuOpenFolder, handleMenuOpenFile, handleExternalOpen]);

  // Windows/Linux: Ctrl+O 打开文件
  useEffect(() => {
    const isMac = navigator.userAgent.toLowerCase().includes("mac");
    if (isMac) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      if (isMenuOrDialogTarget(e.target)) return;
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key === "o") {
        e.preventDefault();
        handleMenuOpenFile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleMenuOpenFile]);

  useShortcutDispatcher({
    context: {
      openSettings: toggleSettings,
      openCreateFolderDialog: () => window.dispatchEvent(new Event("app:open-create-folder")),
      openRssImportDialog: () => window.dispatchEvent(new Event("app:open-rss-import")),
      openUrlCreateDialog: () => window.dispatchEvent(new Event("app:open-url-create")),
      toggleNoteSearch: () => setSearchFocusRequest((current) => current + 1),
      formatNote: () => useNoteStore.getState().formatCurrentNote()
    },
    enabled: isInitialized && !isPresentationMode && !isOperationPending && !isWorkspaceLoading,
    allowedShortcuts: !workspacePath
      ? WELCOME_SHORTCUTS
      : settingsOpen || inSecondaryView
        ? SHARED_SHORTCUTS
        : undefined
  });

  // 检查是否有上次的工作区（快速判断，决定渲染哪个页面）
  useEffect(() => {
    let cancelled = false;
    workspaceIpc
      .getCurrent()
      .then((saved) => {
        if (!cancelled && saved && !receivedExternalOpen.current) {
          setWorkspacePath(saved);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsInitialized(true);
      });
    return () => {
      cancelled = true;
    };
  }, [setWorkspacePath]);

  // 阻止 Electron 默认的文件拖放导航行为
  useEffect(() => {
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
    };
    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
    };

    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("drop", handleDrop);

    return () => {
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("drop", handleDrop);
    };
  }, []);

  // 初始化完成前不渲染（避免闪烁）
  if (!themeReady) return null;
  if (!isInitialized) {
    return <div className="bg-background h-screen w-full" />;
  }

  const settings = settingsOpen && <SettingsPage onBack={closeSettings} />;
  const settingsButton = (
    <ActionHint shortcut="openSettings">
      <IconButton
        data-settings-toggle
        aria-label={t("settings.title")}
        aria-pressed={settingsOpen}
        disabled={isOperationPending}
        onMouseDown={(event) => {
          if (!settingsOpen) event.preventDefault();
        }}
        onClick={toggleSettings}
      >
        <Settings aria-hidden="true" />
      </IconButton>
    </ActionHint>
  );

  return (
    <>
      <SaveConflictDialog />
      <MarkdownImportDetailsDialog />
      {/* 工作区：进入演示模式时淡出，退出时淡入 */}
      <motion.div
        animate={{ opacity: isPresentationMode ? 0 : 1 }}
        transition={{ duration: 0.2, ease: "easeInOut" }}
        onAnimationComplete={() => {
          // 动画完成时同步 showPresentation 状态
          // 进入演示模式（淡出完成）-> 显示演示视图
          // 退出演示模式（淡入完成）-> 隐藏演示视图
          setShowPresentation(isPresentationMode);
        }}
        inert={isPresentationMode}
        className="bg-background flex h-screen min-h-0 w-full flex-col"
      >
        <TitleBar
          disabled={isOperationPending}
          actions={workspacePath && <TerminalToggle disabled={isWorkspaceLoading || isPresentationMode} />}
        >
          {workspacePath && (
            <WorkspaceSearch
              focusRequest={searchFocusRequest}
              disabled={isOperationPending || isPresentationMode}
              onSelectFolder={(id) => {
                if (inSecondaryView) selectMode("files");
                revealFolder(id);
              }}
              onSelectNote={(id) => {
                openAndFocusNote(id, () => {
                  if (inSecondaryView) selectMode("files");
                  revealFolder(parentFolderId(id), false);
                });
              }}
              onSelectMatch={(match) => {
                openAndFocusNote(match.id, () => {
                  if (inSecondaryView) selectMode("files");
                  const view = useViewStore.getState();
                  if (view.isPreviewMode() || (view.isSplitMode() && !view.splitLayout[0]))
                    view.setExclusiveMode("edit");
                  revealFolder(parentFolderId(match.id), false);
                  requestWorkspaceMatch(match);
                });
              }}
            />
          )}
        </TitleBar>
        <div className="relative min-h-0 flex-1">
          {workspacePath ? (
            <NoteWorkspace
              onOpenKnowledge={() => {
                useViewStore.getState().setShowFolderSidebar(true);
                selectMode("knowledge");
              }}
              onOpenKnowledgeFile={(id) =>
                openAndFocusNote(id, () => {
                  selectMode("files");
                  revealFolder(parentFolderId(id), false);
                })
              }
              onOpenGit={() => {
                useViewStore.getState().setShowFolderSidebar(true);
                selectMode("git");
              }}
              mainOverlay={settings}
              onOpenNote={openNote}
              onOpenImportedNote={openImportedNote}
              mode={mode}
              views={
                !isWorkspaceLoading && (
                  <Fragment key={revision}>
                    <CollaborationDialog
                      root={workspacePath}
                      revision={revision}
                      reviewing={mode === "history"}
                      onReview={showReview}
                      onBack={returnToFiles}
                    />
                    <GitWorkspace active={mode === "git"} onBack={returnToFiles} />
                  </Fragment>
                )
              }
              navigation={
                <div className="[&>button[aria-pressed=true]]:bg-selection [&>button[aria-pressed=true]]:text-primary flex w-full items-center justify-center @min-[160px]:gap-1 [&>button]:max-w-1/5 [&>button]:min-w-0 [&>button]:shrink [&>button]:px-0">
                  {settingsButton}
                  <ActionHint>
                    <IconButton
                      data-files-toggle
                      aria-label={t("workspace.files")}
                      aria-pressed={!settingsOpen && mode === "files"}
                      disabled={isOperationPending || isWorkspaceLoading}
                      onClick={() => selectMode("files")}
                    >
                      <Files />
                    </IconButton>
                  </ActionHint>
                  <ActionHint>
                    <IconButton
                      data-knowledge-entry
                      data-knowledge-toggle
                      aria-label={i18n.language.startsWith("zh") ? "知识库" : "Knowledge"}
                      aria-pressed={!settingsOpen && mode === "knowledge"}
                      disabled={isOperationPending || isWorkspaceLoading}
                      onClick={() => selectMode("knowledge")}
                    >
                      <BookOpen />
                    </IconButton>
                  </ActionHint>
                  <ActionHint>
                    <IconButton
                      data-collaboration-toggle
                      aria-label={
                        t("editor:collaboration.workspaceTitle") +
                        (pending
                          ? i18n.language.startsWith("zh")
                            ? " · 待处理 " + pending
                            : " · " + pending + " pending"
                          : unread
                            ? i18n.language.startsWith("zh")
                              ? " · 有新结果"
                              : " · New results"
                            : "")
                      }
                      aria-pressed={!settingsOpen && mode === "history"}
                      disabled={isOperationPending || isWorkspaceLoading}
                      className="relative"
                      onClick={showReview}
                    >
                      <Workflow className={unread || pending ? "text-primary" : undefined} />
                      {pending > 0 ? (
                        <span
                          aria-hidden="true"
                          className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full px-0.5 text-center text-[10px] leading-3.5 tabular-nums"
                        >
                          {pending > 9 ? "9+" : pending}
                        </span>
                      ) : (
                        unread && <span className="bg-primary absolute top-0.5 right-0.5 size-1.5 rounded-full" />
                      )}
                    </IconButton>
                  </ActionHint>
                  <ActionHint>
                    <IconButton
                      data-git-toggle
                      aria-label="Git"
                      aria-pressed={!settingsOpen && mode === "git"}
                      disabled={isOperationPending || isWorkspaceLoading}
                      onClick={() => selectMode("git")}
                    >
                      <GitBranch />
                    </IconButton>
                  </ActionHint>
                </div>
              }
            />
          ) : settings ? (
            <main className="h-full">{settings}</main>
          ) : (
            <WelcomePage settingsButton={settingsButton} />
          )}
        </div>
      </motion.div>

      {/* 演示视图：延迟显示，退出时自动淡出 */}
      <AnimatePresence>{showPresentation && <PresentationView />}</AnimatePresence>

      <Toaster position="bottom-right" />
    </>
  );
}

export default App;
