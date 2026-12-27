// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SnapshotDiff } from "@/features/versions/snapshot-diff";
import { textChanges } from "@shared/text-changes";

function compare(before: string, after: string, restore = false, activeChange = 0) {
  const chunks = textChanges(before, after);
  const panel = document.createElement("div");
  panel.innerHTML = renderToStaticMarkup(
    createElement(SnapshotDiff, {
      before,
      after,
      chunks,
      activeChange,
      left: "原文",
      right: "写入后",
      restoreLabel: "恢复",
      onRestore: restore ? () => undefined : undefined
    })
  );
  return { panel, chunks };
}

it.each([
  ["", "加入第一行\n"],
  ["第一行\n", ""],
  ["有末尾换行\n", "有末尾换行"],
  ["甲\n\n乙\n", "甲\n乙\n"],
  ["\n\n\n乙", "\n乙甲\n"],
  ["\n\n乙", "\n乙"],
  ["\n乙", "\n\n乙"],
  ["<b>原文</b>", "改稿 & 备注 📝"],
  ["同一段落", "同一段落"],
  ["第一行\n\n新地点\n\n最后一行", "第一行\n\n最后一行"],
  ["首段\n" + "长段落".repeat(750) + "\n尾段", "引言\n" + "长段落".repeat(750) + "\n结尾"]
])("preserves both snapshot texts and one slot per side per change (case %#)", (before, after) => {
  const { panel, chunks } = compare(before, after);
  expect(panel.querySelector("[data-diff-side=before]")?.textContent).toBe(before);
  expect(panel.querySelector("[data-diff-side=after]")?.textContent).toBe(after);
  expect(panel.querySelectorAll("button,b")).toHaveLength(0);
  for (const index of chunks.keys()) expect(panel.querySelectorAll(`[data-diff-change="${index}"]`)).toHaveLength(2);
});

it("marks only the navigated change in both columns without selecting a restore action", () => {
  const middle = "同一段落。".repeat(30) + "\n";
  const { panel } = compare("开头\n" + middle + "结尾", "第一段\n" + middle + "最后一段", true, 2);
  expect(panel.querySelectorAll("[data-highlighted]")).toHaveLength(2);
  expect(panel.querySelectorAll('[data-diff-change="1"][data-highlighted]')).toHaveLength(2);
  expect(panel.querySelector("button[aria-current]")).toBeNull();
});

it("keeps a control aligned to each change including a one-sided insertion and deletion", () => {
  const middle = "保持不动的正文。".repeat(12) + "\n";
  const { panel, chunks } = compare("旧地点\n" + middle, middle + "新时间\n", true);
  expect(chunks).toHaveLength(2);
  const buttons = panel.querySelectorAll("button");
  expect(buttons).toHaveLength(2);
  expect(buttons[0].style.gridRow).toBe("2");
  expect(buttons[1].style.gridRow).toBe("4");
  expect(panel.querySelector('[data-diff-side=after] [data-diff-change="0"]')?.textContent).toBe("");
  expect(panel.querySelector('[data-diff-side=before] [data-diff-change="1"]')?.textContent).toBe("");
});
