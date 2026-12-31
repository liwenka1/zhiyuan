// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  RoleDrafts,
  useDraftForm,
  draftKey,
  type DraftBinding
} from "../../apps/desktop/src/renderer/src/features/collaboration/role-drafts";
import { selectedTopicText } from "../../apps/desktop/src/renderer/src/features/knowledge/topic-selection";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("keeps typing that arrived after a save began and does not navigate a replaced form", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const store = new RoleDrafts();
  const binding: DraftBinding = { store, page: { kind: "role" }, owner: null };
  const key = draftKey(binding.page, binding.owner);
  const container = document.body.appendChild(document.createElement("section"));
  container.setAttribute("data-role-pane", "");
  const root = createRoot(container);
  let state!: ReturnType<typeof useDraftForm>;
  function Form() {
    state = useDraftForm(binding, { title: "", text: "" });
    return createElement("form", null, state.fields.text);
  }
  await act(() => root.render(createElement(Form)));
  const form = container.querySelector("form")!;
  await act(() => state.update({ text: "sent" }));
  const pending = state.finish;
  await act(() => state.update({ text: "sent plus new edits" }));
  expect(pending(form)).toBe(false);
  expect(store.items.get(key)?.fields.text).toBe("sent plus new edits");
  const second = state.finish;
  await act(() => root.unmount());
  expect(second(form)).toBe(false);
  expect(store.items.has(key)).toBe(false);
});

it("checks library, path, version and both range endpoints even when the excerpt text is identical", () => {
  document.body.innerHTML =
    '<section data-kb-topic><article data-topic-file="a.md" data-topic-version="1" data-topic-library="east">共同内容</article><span>续</span></section>';
  const topic = { file: "a.md", version: "1", content: "共同内容续" };
  const text = document.querySelector("article")!.firstChild!;
  const selection = window.getSelection()!;
  selection.setBaseAndExtent(text, 0, text, 4);
  expect(selectedTopicText("east", topic)).toBe("共同内容");
  expect(selectedTopicText("west", topic)).toBe("");
  expect(selectedTopicText("east", { ...topic, file: "b.md" })).toBe("");
  expect(selectedTopicText("east", { ...topic, version: "2" })).toBe("");
  expect(selectedTopicText("east", { ...topic, content: "changed" })).toBe("");
  selection.setBaseAndExtent(text, 0, document.querySelector("span")!.firstChild!, 1);
  expect(selectedTopicText("east", topic)).toBe("");
});
