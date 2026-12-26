// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/app/settings/settings-page";
import i18n from "@/lib/i18n";

vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/app/settings/tabs/general-tab", () => ({
  GeneralTab: () => ["general", createPortal(createElement("button", { id: "popup" }), document.body, "popup")]
}));
vi.mock("@/components/app/settings/tabs/export/export-tab", () => ({ ExportTab: () => "export" }));
vi.mock("@/components/app/settings/tabs/shortcuts", () => ({ ShortcutsTab: () => "shortcuts" }));
vi.mock("@/components/app/settings/tabs/github-tab", () => ({ GitHubTab: () => "github" }));
vi.mock("@/features/collaboration/codex-connection", () => ({ CodexConnectionPanel: () => "collaboration" }));
vi.mock("@/components/app/settings/tabs/about-tab", () => ({ AboutTab: () => "about" }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onBack = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["zh", "en"])("keeps settings navigation and close in a single labeled toolbar (%s)", async (language) => {
  await i18n.changeLanguage(language);
  await act(() => root.render(createElement(SettingsPage, { onBack })));
  const heading = host.querySelector("h1")!;
  expect(document.activeElement).toBe(heading);
  expect(heading.textContent).toBe(i18n.t("settings.title"));
  const toolbar = host.querySelector("[data-workspace-toolbar]")!;
  expect(toolbar.querySelector('[role="tablist"]')?.getAttribute("aria-labelledby")).toBe(heading.id);
  const tabs = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const sections = ["general", "export", "shortcuts", "github", "collaboration", "about"];
  expect(tabs.map((tab) => tab.ariaLabel)).toEqual(sections.map((key) => i18n.t("settings." + key)));
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  for (const [index, tab] of tabs.entries()) {
    await act(() => tab.click());
    expect(tab.getAttribute("aria-selected")).toBe("true");
    const panel = document.getElementById(tab.getAttribute("aria-controls")!);
    expect(panel?.textContent).toBe(sections[index]);
  }
  const close = toolbar.querySelector<HTMLButtonElement>("button:last-child:not([role=tab])")!;
  expect(close.ariaLabel).toBe(i18n.t("settings.close"));
  await act(() => close.click());
  expect(onBack).toHaveBeenCalledOnce();
});

it("closes on Escape while ignoring popup, composing, repeated and already handled events", async () => {
  await act(() => root.render(createElement(SettingsPage, { onBack })));
  const escape = async (target: Element, options: KeyboardEventInit = {}, handled = false) => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options });
    if (handled) event.preventDefault();
    await act(() => {
      target.dispatchEvent(event);
    });
    return event;
  };
  const heading = host.querySelector("h1")!;
  await escape(document.getElementById("popup")!);
  await escape(heading, { isComposing: true });
  await escape(heading, { repeat: true });
  await escape(heading, {}, true);
  expect(onBack).not.toHaveBeenCalled();
  expect((await escape(heading)).defaultPrevented).toBe(true);
  expect(onBack).toHaveBeenCalledOnce();
});
