import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle, usePanelRef } from "@/components/ui/resizable";
import { useViewStore, useWorkspaceStore } from "@/stores";

const TerminalPanel = lazy(async () => ({ default: (await import("./terminal-panel")).TerminalPanel }));

export function TerminalDock({ children }: { children: ReactNode }) {
  const open = useViewStore((state) => state.isTerminalOpen);
  const panelRef = usePanelRef();
  const containerRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const revision = useWorkspaceStore((state) => state.revision);
  const loading = useWorkspaceStore((state) => state.isLoading);
  // Avoid starting a shell until requested. Hiding the panel keeps its processes and tabs alive.
  const [sessionRevision, setSessionRevision] = useState<number>();
  if (open && !loading && revision !== sessionRevision) setSessionRevision(revision);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const panel = panelRef.current;
    if (!container || !panel) return;

    if (!open) {
      const target = returnFocus.current;
      returnFocus.current = null;
      // A view switch or a click elsewhere may already have moved keyboard focus.
      const active = document.activeElement;
      if (
        (active === document.body || active?.closest("#workspace-terminal, [data-terminal-toggle]")) &&
        target?.isConnected &&
        !target.closest("[inert]") &&
        target.checkVisibility()
      )
        target.focus({ preventScroll: true });
      return;
    }

    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
    const resize = () => panel.resize(useViewStore.getState().terminalHeight);
    resize();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [open, panelRef]);

  return (
    <div ref={containerRef} className="h-full min-h-0 overflow-hidden">
      <ResizablePanelGroup
        orientation="vertical"
        disabled={!open}
        onLayoutChanged={() => {
          if (!open || !panelRef.current) return;
          const height = panelRef.current.getSize().inPixels;
          const view = useViewStore.getState();
          if (height > 0 && Math.round(height) !== view.terminalHeight) view.setTerminalHeight(height);
        }}
      >
        <ResizablePanel id="workspace-detail" minSize="40%" className="bg-canvas">
          {children}
        </ResizablePanel>
        {open && <ResizableHandle className="bg-divider hover:bg-primary h-px transition-colors" />}
        <ResizablePanel
          id="workspace-terminal"
          panelRef={panelRef}
          defaultSize="0%"
          minSize={open ? 140 : 0}
          maxSize={open ? "60%" : "0%"}
          collapsible
          collapsedSize="0%"
          onResize={(size, _, previous) => {
            // Removing the handle during ResizeObserver delivery invalidates the same panel's size.
            if (!open || !previous?.inPixels || size.inPixels !== 0) return;
            requestAnimationFrame(() => {
              if (containerRef.current?.clientHeight && panelRef.current?.isCollapsed()) {
                useViewStore.getState().setTerminalOpen(false);
              }
            });
          }}
        >
          <div inert={!open} className="h-full overflow-hidden">
            {sessionRevision === revision && (
              <Suspense fallback={null}>
                <TerminalPanel key={revision} open={open} />
              </Suspense>
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
