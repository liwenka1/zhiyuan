import { ActionHint } from "@/components/app/action-hint";
import { ItemMenu } from "@/components/app/item-menu";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, SquareTerminal, PanelBottomClose, X } from "lucide-react";
import { ListRow } from "@/components/app/list-row";
import { InputDialog } from "@/components/input-dialog";
import { IconButton } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, useGroupRef } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useViewStore } from "@/stores";
import { cn } from "@/lib/utils";
import { useTerminal } from "../hooks/use-terminal";
import "@xterm/xterm/css/xterm.css";

export function TerminalPanel({ open }: { open: boolean }) {
  const { t } = useTranslation("common");
  const sessionName = (session: TerminalSession) => session.label ?? t("terminal.name", { index: session.index });
  const setTerminalOpen = useViewStore((state) => state.setTerminalOpen);
  const splitGroupRef = useGroupRef();
  const nextIndexRef = useRef(2);
  const [sessions, setSessions] = useState(() => [createTerminalSession(1)]);
  const [activeSessionId, setActiveSessionId] = useState(() => sessions[0]?.id ?? "");
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const hasSessionList = sessions.length >= 2;

  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? sessions[0];
  const renamingSession = useMemo(
    () => sessions.find((session) => session.id === renamingSessionId) ?? null,
    [renamingSessionId, sessions]
  );

  const handleAddTerminal = useCallback(() => {
    const index = nextIndexRef.current;
    nextIndexRef.current += 1;
    const nextSession = createTerminalSession(index);
    setSessions((prev) => [...prev, nextSession]);
    setActiveSessionId(nextSession.id);
  }, []);

  const handleActivateSession = useCallback((id: string) => {
    setActiveSessionId(id);
  }, []);

  const handleRemoveSession = useCallback((id: string) => {
    setSessions((prev) => {
      if (prev.length <= 1) return prev;
      const removeIndex = prev.findIndex((session) => session.id === id);
      if (removeIndex < 0) return prev;

      const nextSessions = prev.filter((session) => session.id !== id);
      setActiveSessionId((currentActiveId) => {
        if (currentActiveId !== id) return currentActiveId;
        const fallbackSession = nextSessions[removeIndex] ?? nextSessions[removeIndex - 1] ?? nextSessions[0];
        return fallbackSession?.id ?? "";
      });
      return nextSessions;
    });
  }, []);

  const handleRenameSession = useCallback((id: string, label: string) => {
    const nextLabel = label.trim();
    if (!nextLabel) return;
    setSessions((prev) => prev.map((session) => (session.id === id ? { ...session, label: nextLabel } : session)));
  }, []);

  useEffect(() => {
    if (!splitGroupRef.current) return;
    if (hasSessionList) {
      splitGroupRef.current.setLayout({ "terminal-main": 78, "terminal-list": 22 });
    } else {
      splitGroupRef.current.setLayout({ "terminal-main": 100, "terminal-list": 0 });
    }
  }, [hasSessionList, splitGroupRef]);

  const sessionItems = (id: string) => (
    <>
      <ContextMenuItem data-terminal-rename onClick={() => setRenamingSessionId(id)}>
        <Pencil />
        {t("terminal.rename")}
      </ContextMenuItem>
      {hasSessionList && (
        <ContextMenuItem variant="destructive" data-terminal-close onClick={() => handleRemoveSession(id)}>
          <X />
          {t("terminal.close")}
        </ContextMenuItem>
      )}
    </>
  );
  return (
    <section
      className="terminal-panel bg-background flex h-full min-h-0 flex-col"
      onKeyDown={(event) => {
        // Escape belongs to the shell, not the workspace behind it.
        if (event.key === "Escape") event.stopPropagation();
      }}
    >
      <div className="bg-background text-muted-foreground flex items-center gap-2 px-2 py-1 text-xs">
        <SquareTerminal aria-hidden className="size-3.5 shrink-0" />
        <ItemMenu items={sessionItems(activeSession.id)}>
          <button
            type="button"
            data-terminal-name
            title={t("terminal.rename")}
            aria-label={sessionName(activeSession) + " · " + t("terminal.rename")}
            onClick={() => setRenamingSessionId(activeSession.id)}
            className="hover:bg-muted hover:text-foreground focus-visible:ring-ring mr-auto min-h-6 min-w-0 truncate rounded px-1 font-sans font-medium outline-none focus-visible:ring-1"
          >
            {sessionName(activeSession)}
          </button>
        </ItemMenu>
        <div className="flex shrink-0 items-center gap-1">
          <ActionHint>
            <IconButton
              data-terminal-new
              aria-label={t("terminal.new")}
              size="icon-compact"
              onClick={handleAddTerminal}
            >
              <Plus className="size-3.5" />
            </IconButton>
          </ActionHint>
          <ActionHint shortcut="toggleTerminal" label={t("terminal.hideHint")}>
            <IconButton
              data-terminal-hide
              aria-label={t("terminal.hide")}
              size="icon-compact"
              onClick={() => setTerminalOpen(false)}
            >
              <PanelBottomClose className="size-3.5" />
            </IconButton>
          </ActionHint>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ResizablePanelGroup orientation="horizontal" className="h-full" groupRef={splitGroupRef}>
          <ResizablePanel id="terminal-main" defaultSize={hasSessionList ? "78%" : "100%"} minSize="55%">
            <div className="terminal-panel__viewport relative h-full min-h-0 overflow-hidden">
              {sessions.map((session) => (
                <TerminalSessionView
                  key={session.id}
                  sessionId={session.id}
                  isActive={open && session === activeSession}
                />
              ))}
            </div>
          </ResizablePanel>

          <ResizableHandle
            className={
              sessions.length >= 2
                ? "bg-border hover:bg-primary w-px transition-colors"
                : "pointer-events-none w-0 border-0 bg-transparent p-0 opacity-0"
            }
          />

          <ResizablePanel
            id="terminal-list"
            defaultSize={hasSessionList ? "22%" : "0%"}
            minSize={hasSessionList ? "112px" : "0%"}
            maxSize="40%"
            collapsible={!hasSessionList}
            collapsedSize="0%"
          >
            {hasSessionList ? (
              <ScrollArea className="terminal-panel__list h-full">
                <div className="terminal-panel__list-inner">
                  {sessions.map((session) => (
                    <ItemMenu key={session.id} items={sessionItems(session.id)}>
                      <div data-terminal-tab className="group/session relative min-w-0">
                        <ListRow
                          selected={session === activeSession}
                          aria-pressed={session === activeSession}
                          className={cn(
                            "terminal-panel__list-item h-8 px-2 py-1.5 group-focus-within/session:pr-7 group-hover/session:pr-7",
                            session === activeSession && "is-active"
                          )}
                          onClick={() => handleActivateSession(session.id)}
                          label={sessionName(session)}
                          labelClassName="text-xs font-medium"
                        />
                        <div className="pointer-events-none absolute inset-y-0 right-1 z-20 flex items-center opacity-0 group-focus-within/session:pointer-events-auto group-focus-within/session:opacity-100 group-hover/session:pointer-events-auto group-hover/session:opacity-100">
                          <ActionHint label={t("terminal.closeHint", { name: sessionName(session) })}>
                            <IconButton
                              data-terminal-close-shortcut
                              aria-label={t("terminal.closeSession", { name: sessionName(session) })}
                              size="icon-xs"
                              className="hover:text-destructive"
                              onClick={() => handleRemoveSession(session.id)}
                            >
                              <X />
                            </IconButton>
                          </ActionHint>
                        </div>
                      </div>
                    </ItemMenu>
                  ))}
                </div>
              </ScrollArea>
            ) : null}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      <InputDialog
        open={Boolean(renamingSession)}
        onOpenChange={(open) => {
          if (!open) setRenamingSessionId(null);
        }}
        title={t("terminal.rename")}
        placeholder={t("terminal.namePlaceholder")}
        defaultValue={renamingSession ? sessionName(renamingSession) : ""}
        onConfirm={(value) => {
          if (!renamingSession) return;
          handleRenameSession(renamingSession.id, value);
          setRenamingSessionId(null);
        }}
      />
    </section>
  );
}

interface TerminalSessionViewProps {
  sessionId: string;
  isActive: boolean;
}

function TerminalSessionView({ sessionId, isActive }: TerminalSessionViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  useTerminal({ containerRef, isActive });

  return (
    <div
      data-terminal-id={sessionId}
      className={isActive ? "terminal-panel__session is-active" : "terminal-panel__session"}
    >
      <div ref={containerRef} className="h-full w-full overflow-hidden pl-2" />
    </div>
  );
}

interface TerminalSession {
  id: string;
  index: number;
  label?: string;
}

function createTerminalSession(index: number): TerminalSession {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `terminal-${index}`;
  return { id, index };
}
