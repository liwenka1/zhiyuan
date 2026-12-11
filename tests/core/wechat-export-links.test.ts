import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildClipboardDocument, buildWechatClipboardDocument } from "@/features/export/lib/export-pipeline";

const requireFromDesktop = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));
const { JSDOM } = requireFromDesktop("jsdom") as {
  JSDOM: new () => { window: { DOMParser: typeof DOMParser; close: () => void } };
};
const dom = new JSDOM();
const note = { id: "note", title: "示例", filePath: "/workspace/note.md" };

async function wechatDocument(content: string) {
  const html = await buildWechatClipboardDocument({ ...note, content }, "default");
  return new DOMParser().parseFromString(html, "text/html");
}

describe("WeChat clipboard link references", () => {
  beforeAll(() => vi.stubGlobal("DOMParser", dom.window.DOMParser));
  afterAll(() => {
    vi.unstubAllGlobals();
    dom.window.close();
  });

  it("keeps numbered destinations as visible text after the editor strips links", async () => {
    const start = "https://example.org/guide?lang=zh&v=2#start";
    const end = "https://example.org/guide?lang=zh&v=2#end";
    const content = [
      `先读[**使用指南**](${start})，再看[相同指南][guide]和<a href="${end}">结语</a>。`,
      `[guide]: ${start}`
    ].join("\n\n");
    const doc = await wechatDocument(content);
    expect(doc.querySelector("a strong")?.textContent).toBe("使用指南");
    expect([...doc.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([start, start, end]);
    for (const link of doc.querySelectorAll("a")) link.replaceWith(...link.childNodes);

    expect(doc.querySelector("p")?.textContent).toBe("先读使用指南[1]，再看相同指南[1]和结语[2]。");
    const references = doc.body.lastElementChild!;
    expect(references.querySelector("h2")?.textContent).toBe("参考链接");
    const entries = [...references.querySelectorAll("p")];
    expect(entries.map((entry) => entry.firstChild?.textContent)).toEqual(["[1] 使用指南", "[2] 结语"]);
    expect(entries.map((entry) => entry.lastChild?.textContent)).toEqual([start, end]);

    const regularHtml = await buildClipboardDocument({ ...note, content }, "default");
    const regular = new DOMParser().parseFromString(regularHtml, "text/html");
    expect(regular.querySelector("p")?.textContent).toBe("先读使用指南，再看相同指南和结语。");
    expect(regular.body.textContent).not.toContain(start);
  });

  it("preserves WeChat article links and uses the destination of a linked image", async () => {
    const article = "https://mp.weixin.qq.com/s/example";
    const doc = await wechatDocument(
      `[公众号文章](${article})\n\n[![封面](https://img.example.org/cover.png)](//example.org/book)`
    );
    expect(doc.querySelector("a")?.getAttribute("href")).toBe(article);
    expect(doc.querySelector("a img")?.getAttribute("alt")).toBe("封面");
    const entries = [...doc.querySelectorAll("section p")];
    expect(entries.map((entry) => entry.firstChild?.textContent)).toEqual(["[1] 公众号文章", "[2] 封面"]);
    expect(entries.map((entry) => entry.lastChild?.textContent)).toEqual([article, "https://example.org/book"]);
  });

  it("keeps a continuous, copyable address when the label wraps or the HTML destination contains spaces", async () => {
    const guide = "https://example.org/guide";
    const team = "https://example.org/team%20guide?q=a%20b#top";
    const doc = await wechatDocument(
      [
        `[https://example.org/\nguide](${guide})`,
        `<a href="${guide}"><span>https:</span>//example.org/<br>guide</a>`,
        `<a href="${guide}"><span>https:</span>//example.org/<span style="display:block">guide</span></a>`,
        '<a href="https://example.org/team guide?q=a b#top">团队指南</a>',
        `[https://example.org/team guide?q=a b#top](${team})`,
        "<https://example.org/指南>"
      ].join("\n\n")
    );
    for (const link of doc.querySelectorAll("a")) link.replaceWith(...link.childNodes);
    expect([...doc.querySelectorAll("sup")].map((marker) => marker.textContent)).toEqual([
      "[1]",
      "[1]",
      "[1]",
      "[2]",
      "[2]"
    ]);
    expect([...doc.querySelectorAll("section p")].map((entry) => entry.lastChild?.textContent)).toEqual([guide, team]);
  });

  it("uses one readable label for linked images and formulas without altering the body", async () => {
    const article = "https://example.org/article";
    const cover = "https://example.org/cover";
    const video = "https://example.org/video";
    const doc = await wechatDocument(
      [
        `[![纸鸢](cover.png) 的 $E=mc^2$ 公式](${article})`,
        `[![${cover}](cover.png)](${cover})`,
        `<a href="${video}"><video src="clip.mp4" controls></video></a>`
      ].join("\n\n")
    );
    expect(doc.querySelector("a .katex annotation")?.textContent).toBe("E=mc^2");
    expect(doc.querySelector("a img")?.getAttribute("alt")).toBe("纸鸢");
    const entries = [...doc.querySelectorAll("section p")];
    expect(entries.map((entry) => entry.firstChild?.textContent)).toEqual(["[1] 纸鸢 的 E=mc^2 公式", "[2]", "[3]"]);
    expect(entries.map((entry) => entry.lastChild?.textContent)).toEqual([article, cover, video]);
  });

  it("keeps hidden draft links and hidden label text out of the visible reference section", async () => {
    const doc = await wechatDocument(
      [
        '<div style="display: none"><p><a href="https://example.org/draft">内部草稿</a></p></div>',
        '[<span style="visibility: hidden">草稿</span>](https://example.org/unpublished)',
        '[使用<span style="display: none">内部</span>说明](https://example.org/guide)',
        '<div style="visibility: hidden"><span style="visibility: visible"><a href="https://example.org/public">附录</a></span></div>'
      ].join("\n\n")
    );
    expect(doc.querySelectorAll("sup")).toHaveLength(2);
    const entries = [...doc.querySelectorAll("section p")];
    expect(entries.map((entry) => entry.firstChild?.textContent)).toEqual(["[1] 使用说明", "[2] 附录"]);
    expect(entries.map((entry) => entry.lastChild?.textContent)).toEqual([
      "https://example.org/guide",
      "https://example.org/public"
    ]);
  });

  it("leaves visible URLs alone and omits references for local paths, anchors, images and code", async () => {
    const bare = "https://example.org/visible";
    const doc = await wechatDocument(
      [
        bare,
        "[本地附件](./draft.pdf) [页内](#intro)",
        "![插图](https://img.example.org/figure.png)",
        "`[代码示例](https://example.org/code)`"
      ].join("\n\n")
    );
    expect(doc.querySelector("a")?.textContent).toBe(bare);
    expect(doc.body.textContent?.split(bare)).toHaveLength(2);
    expect(doc.querySelector("sup, section")).toBeNull();
  });

  it("copies the visible summary of closed details and preserves the contents of open details", async () => {
    const summary = "https://example.org/summary";
    const published = "https://example.org/published";
    const draft = '<a href="https://example.org/draft">Internal draft</a>';
    const doc = await wechatDocument(
      [
        `<details>${draft}<summary><a href="${summary}">Summary</a></summary><summary>${draft}</summary></details>`,
        `<details open><summary>Published section</summary><a href="${published}">Article</a><details>${draft}</details></details>`,
        `<dialog>${draft}</dialog><dialog open><a href="${published}">Public dialog</a></dialog>`
      ].join("\n\n")
    );
    expect(doc.body.innerHTML).not.toMatch(/draft/i);
    for (const link of doc.querySelectorAll("a")) link.replaceWith(...link.childNodes);
    expect(doc.querySelector("summary")?.textContent).toBe("Summary[1]");
    expect(doc.body.textContent).toContain("Article[2]");
    expect(doc.body.textContent).toContain("Public dialog[2]");
    expect([...doc.querySelectorAll(".wechat-link-references p")].map((entry) => entry.lastChild?.textContent)).toEqual(
      [summary, published]
    );
  });

  it("keeps only visible image references when preparing WeChat resources", async () => {
    const doc = await wechatDocument(
      [
        "![Published][figure]\n\n[figure]: images/figure.png",
        '<details><summary>Public summary</summary><img src="draft-folded.png"></details>',
        '<img style="display:none" src="draft-hidden.png">',
        '<div style="visibility:hidden;background-image:url(https://example.org/draft-background.png)"><img style="visibility:visible" src="public.png"></div>'
      ].join("\n\n")
    );
    expect(doc.body.innerHTML).not.toContain("draft-");
    expect([...doc.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      expect.stringContaining("figure.png"),
      expect.stringContaining("public.png")
    ]);
  });

  it("copies only visible draft content even if the receiving editor drops HTML attributes", async () => {
    const guide = "https://example.org/guide?q=1&v=2#part";
    const doc = await wechatDocument(
      [
        '<div hidden><a href="https://example.org/draft1">Draft one</a></div>',
        '<a href="https://example.org/draft2" style="display: none !important">Draft two</a>',
        `<p style="visibility:hidden">Draft three <a style="visibility:visible" href="${guide}">Guide</a></p>`,
        "[ <span hidden>Draft four</span> ](https://example.org/draft4)",
        '<span style="opacity:0"><a style="visibility:visible" href="https://example.org/draft5">Draft five</a></span>',
        `[Again](${guide})`
      ].join("\n\n")
    );
    for (const link of doc.querySelectorAll("a")) link.replaceWith(...link.childNodes);
    for (const element of doc.body.querySelectorAll("[style], [hidden]")) {
      element.removeAttribute("style");
      element.removeAttribute("hidden");
    }
    expect(doc.body.textContent).not.toMatch(/draft/i);
    expect([...doc.querySelectorAll("sup")].map((marker) => marker.textContent)).toEqual(["[1]", "[1]"]);
    expect([...doc.querySelectorAll(".wechat-link-references p")].map((entry) => entry.lastChild?.textContent)).toEqual(
      [guide]
    );
  });
});
