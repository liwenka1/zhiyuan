import { ActionHint } from "@/components/app/action-hint";
import { useEffect, useId, useRef } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Plug, Github, Info, Keyboard, Share2, SlidersHorizontal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { WorkspaceToolbar } from "@/components/app/workspace-toolbar";
import { IconButton } from "@/components/ui/button";
import { toggleVariants } from "@/components/ui/toggle";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AboutTab } from "./tabs/about-tab";
import { ExportTab } from "./tabs/export/export-tab";
import { CodexConnectionPanel } from "@/features/collaboration/codex-connection";
import { GeneralTab } from "./tabs/general-tab";
import { GitHubTab } from "./tabs/github-tab";
import { ShortcutsTab } from "./tabs/shortcuts";

const tabs = [
  { id: "general", icon: SlidersHorizontal, Content: GeneralTab },
  { id: "export", icon: Share2, Content: ExportTab },
  { id: "shortcuts", icon: Keyboard, Content: ShortcutsTab },
  { id: "github", icon: Github, Content: GitHubTab },
  { id: "collaboration", icon: Plug, Content: CodexConnectionPanel },
  { id: "about", icon: Info, Content: AboutTab }
] as const;

export function SettingsPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation("common");
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <section
      data-settings-page
      aria-labelledby={titleId}
      className="bg-background @container flex h-full min-h-0 min-w-0 flex-col"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.repeat ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          return;
        }
        // Hover help can be open while keyboard focus remains elsewhere on this page.
        if (event.currentTarget.querySelector("[data-color-help][data-popup-open]")) return;
        // Portaled dialogs and popups handle Escape themselves.
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <h1 id={titleId} ref={titleRef} tabIndex={-1} className="sr-only">
        {t("settings.title")}
      </h1>
      <Tabs.Root defaultValue="general" className="flex min-h-0 flex-1 flex-col">
        <WorkspaceToolbar>
          <Tabs.List aria-labelledby={titleId} className="mr-auto flex min-w-0 items-center gap-1">
            {tabs.map(({ id, icon: Icon }) => (
              <Tabs.Tab
                key={id}
                aria-label={t(`settings.${id}`)}
                value={id}
                className={toggleVariants({
                  size: "icon-sm",
                  className:
                    "text-muted-foreground data-active:bg-selection data-active:text-primary @min-[30rem]:w-auto @min-[30rem]:px-1.5"
                })}
              >
                <Icon aria-hidden="true" className="size-4 @min-[30rem]:hidden @min-[38rem]:block" />
                <span className="hidden @min-[30rem]:inline">{t(`settings.${id}`)}</span>
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <ActionHint>
            <IconButton aria-label={t("settings.close")} onClick={onBack}>
              <X aria-hidden="true" />
            </IconButton>
          </ActionHint>
        </WorkspaceToolbar>

        {tabs.map(({ id, Content }) => (
          <Tabs.Panel
            key={id}
            value={id}
            className="focus-visible:ring-ring/50 min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            <ScrollArea className="h-full">
              <div className="mx-auto max-w-3xl px-4 py-5 @lg:px-6">
                <Content />
              </div>
            </ScrollArea>
          </Tabs.Panel>
        ))}
      </Tabs.Root>
    </section>
  );
}
