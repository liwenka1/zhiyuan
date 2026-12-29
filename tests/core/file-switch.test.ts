// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GitFile, GitFileStatus } from "@shared/git";
import { useGitComparison } from "@/features/git/use-git-comparison";
import { PreviewPane } from "@/features/versions/preview-pane";
import { FileLoading } from "@/features/editor/components/file-preview/file-unavailable";
import { PreviewReady } from "@/features/editor/components/file-preview/preview-transition";
import { ExportPreview } from "@/features/editor/components/export-preview";
import { deferred } from "./helpers/deferred";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/lib/open-workspace-file", () => ({ chooseApplication: vi.fn() }));

const compare = vi.fn();
const action = vi.fn();
const staged: GitFile = { area: "staged", file: "chapter.md", code: "M" };
const working: GitFile = { ...staged, area: "working" };
const other: GitFile = { ...working, file: "another.md" };
const status: GitFileStatus = {
  files: [staged, working, other],
  branch: "main",
  head: "head",
  stagedKey: "x",
  merging: false
};
const ok = (after: string) => ({ ok: true, value: { kind: "text", before: "", after } });
let root: Root;
let host: HTMLElement;

function Preview({ row, snapshot }: { row: GitFile; snapshot: GitFileStatus }) {
  const { pending, view, failed } = useGitComparison({ row, status: snapshot });
  const caption = row.area + " " + row.file;
  return createElement(PreviewPane, {
    pending,
    children: failed
      ? "error"
      : createElement("button", { onClick: action }, caption + " " + (view?.kind === "text" ? view.after : ""))
  });
}

async function select(row: GitFile, snapshot = status) {
  await act(async () => root.render(createElement(Preview, { row, snapshot })));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("api", { git: { compare } });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("keeps the old heading and content together but inert, then ignores a late result", async () => {
  const slow = deferred<ReturnType<typeof ok>>();
  const fast = deferred<ReturnType<typeof ok>>();
  compare.mockResolvedValueOnce(ok("index")).mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
  await select(staged);
  const button = host.querySelector("button")!;
  await select(working);
  expect(host.querySelector("button")).toBe(button);
  expect(button.closest("[inert]")).not.toBeNull();
  button.click();
  expect(action).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(180));
  expect(host.textContent).toBe("staged chapter.md index");
  act(() => vi.advanceTimersByTime(100));
  expect(host.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("fileView.loading");
  expect(host.textContent).toBe("staged chapter.md index");
  await select(other);
  await act(async () => fast.resolve(ok("latest")));
  await act(async () => slow.resolve(ok("outdated")));
  expect(host.textContent).toBe("working another.md latest");
  expect(host.querySelector("[inert], [data-preview-progress]")).toBeNull();
  host.querySelector("button")!.click();
  expect(action).toHaveBeenCalledOnce();
});

it("separates index and disk, invalidates on a new snapshot and releases the previous result on failure", async () => {
  compare.mockResolvedValueOnce(ok("staged")).mockResolvedValueOnce(ok("disk"));
  await select(staged);
  await select(working);
  expect(host.textContent).toBe("working chapter.md disk");
  await select(staged);
  expect(host.textContent).toBe("staged chapter.md staged");
  expect(compare).toHaveBeenCalledTimes(2);
  compare.mockResolvedValueOnce(ok("second edit"));
  await select(working, { ...status });
  expect(host.textContent).toBe("working chapter.md second edit");
  compare.mockRejectedValueOnce(new Error("gone"));
  await select(other);
  expect(host.textContent).toBe("error");
  expect(host.querySelector("[inert], button, [data-preview-progress]")).toBeNull();
  compare.mockResolvedValueOnce(ok("refreshed"));
  await select({ ...staged });
  expect(host.textContent).toBe("staged chapter.md refreshed");
});

it("does not flash a progress label for quick document previews or leave a timer after closing", async () => {
  await act(async () => root.render(createElement(FileLoading)));
  act(() => vi.advanceTimersByTime(120));
  expect(host.querySelector("[data-preview-progress]")).toBeNull();
  act(() => root.render(null));
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => root.render(createElement(FileLoading)));
  act(() => vi.advanceTimersByTime(300));
  expect(host.textContent).toBe("");
  expect(host.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("fileView.loading");
});

it("uses a single progress indicator for a slow switch and for in-place export rendering", () => {
  const preview = createElement(ExportPreview, { previewDoc: "", isRendering: true, isActive: true });
  const switching = createElement(PreviewReady, { value: vi.fn() }, preview);
  act(() => root.render(createElement("div", null, createElement(FileLoading), switching)));
  act(() => vi.advanceTimersByTime(400));
  expect(host.querySelectorAll("[role=progressbar]")).toHaveLength(1);
  expect(host.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("fileView.loading");
  act(() => root.render(preview));
  act(() => vi.advanceTimersByTime(400));
  expect(host.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("toolbar.exportPreviewOpening");
});
