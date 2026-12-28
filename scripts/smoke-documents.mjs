// Open the built application on generated documents only, in an isolated temporary profile.
import { app, shell } from "electron";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../apps/desktop/package.json", import.meta.url));
const { PDFDocument } = require("pdf-lib");
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-docs-")));
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
const workspace = path.join(root, "workspace");
mkdirSync(workspace);
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  const directory = path.join(root, key);
  mkdirSync(directory);
  app.setPath(key, directory);
}
const file = (name) => path.join(workspace, name);
const write = (name, content) => writeFileSync(file(name), content);
const start = file("start.markdown");
write("start.markdown", "# Start here" + "\n\nMarkdown paragraph".repeat(80));
write("memo.txt", "\uFEFFhello\r\nsearchneedle\r\n");
write("data.json", '{"key":123}');
write("bad.txt", Buffer.from([255, 0, 1]));
write("source.ts", "function parseCore() {\n  const secret = 1;\n  return secret;\n}\n");
const script = 'const articles = [\n  "Item 1",\n  "Item 2"\n];\n//' + " wide".repeat(100) + "\n// line".repeat(90);
write("articles.js", script);
write("grid.csv", 'name,score\r\n"Hello, world",001\r\n');
write("tabs.tsv", "a\tb\tc\n1\t2\t3");
write("pages.csv", "row,content\n".repeat(240));
write("web.html", '<h1>Static example</h1><script>window.danger = true</script><img src="https://invalid.test/pixel">');
write("example.HTM", "<p>Example page</p>");
write("post.mdx", "# Post title\n\n<Widget />");
write("backup.zip", "unsupported");
write("broken.pdf", "invalid");
const pdf = await PDFDocument.create();
for (const label of ["First page", "Second page"]) pdf.addPage([360, 400]).drawText(label, { x: 40, y: 300, size: 16 });
const pdfPath =
  "归档/项目/文档/设计/评审/记录/附件/修订稿/这是一份用于检查狭窄窗口下文件名和翻页按钮布局的长文档-book.pdf";
mkdirSync(path.dirname(file(pdfPath)), { recursive: true });
write(pdfPath, await pdf.save());

const documents = ["docx", "pptx", "odt", "odp", "epub"];
const { parseOffice } = await import(require.resolve("officeparser/slim"));
const rtf = Buffer.from("{\\rtf1\\ansi Local Sample}");
write("read.rtf", rtf);
const ast = await parseOffice(rtf, { fileType: "rtf", allowRemoteAssets: false });
for (const ext of documents) write("read." + ext, (await ast.to(ext)).value);
documents.push("rtf");
const xlsx = require("@e965/xlsx");
const book = xlsx.utils.book_new();
for (const text of ["First sheet", "Second sheet"])
  xlsx.utils.book_append_sheet(
    book,
    xlsx.utils.aoa_to_sheet([
      [text, "200"],
      ["Test", 1234]
    ]),
    text
  );
for (const ext of ["xls", "xlsx", "ods"]) write("multi." + ext, xlsx.write(book, { type: "buffer", bookType: ext }));
// A local CFB stream with one TextCharsAtom, exercising the old PowerPoint decoder.
const ppt = xlsx.CFB.utils.cfb_new();
const content = Buffer.from("Local Sample", "utf16le");
const header = Buffer.alloc(8);
header.writeUInt16LE(4000, 2);
header.writeUInt32LE(content.length, 4);
xlsx.CFB.utils.cfb_add(ppt, "PowerPoint Document", Buffer.concat([header, content]));
write("read.ppt", xlsx.CFB.write(ppt, { type: "buffer" }));
documents.push("ppt");
if (process.platform === "darwin") {
  execFileSync("/usr/bin/textutil", ["-convert", "doc", "-output", file("read.doc"), file("read.rtf")]);
  documents.push("doc");
}
write("broken.docx", "invalid");
write("broken.xls", "invalid");
for (const ext of ["xml", "yaml", "yml"]) write("plain." + ext, "localtext");
const unexpected = [];
shell.openPath = async (path) => {
  unexpected.push(path);
  return "external open blocked by test";
};
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

async function exercise(win) {
  const web = win.webContents;
  win.setIgnoreMouseEvents(true);
  web.setBackgroundThrottling(false);
  web.session.webRequest.onBeforeRequest({ urls: ["https://invalid.test/*"] }, (details, callback) => {
    unexpected.push(details.url);
    callback({ cancel: true });
  });
  // Find rendered text across process boundaries without running JS in the sandbox.
  const renderedFrame = async (expected) => {
    for (let i = 0; i < 40; i++) {
      const matches = await new Promise((resolve) => {
        const request = web.findInPage(expected);
        const receive = (_event, result) => {
          if (result.requestId !== request || !result.finalUpdate) return;
          web.removeListener("found-in-page", receive);
          resolve(result.matches);
        };
        web.on("found-in-page", receive);
      });
      web.stopFindInPage("clearSelection");
      if (matches) return;
      await delay(50);
    }
    throw new Error("Missing rendered frame content: " + expected);
  };
  const evaluate = (source) => web.executeJavaScript(source);
  const wait = async (source) => {
    const until = Date.now() + 12000;
    while (Date.now() < until) {
      if (await evaluate("Boolean(" + source + ")")) return;
      await delay(60);
    }
    console.error(await evaluate("document.body.innerText.slice(0,500)"));
    throw new Error("Timeout: " + source);
  };
  const query = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  const click = async (selector) => {
    const target = query(selector);
    await wait(target);
    await evaluate(target + ".click()");
  };
  const input = query("input[role=combobox]");
  const open = async (name, text = name) => {
    console.log("Opening", name);
    // Let the previous row hand focus to its new editor before the next independent search.
    await evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))");
    await evaluate(input + ".focus();" + input + ".select()");
    await wait(`document.activeElement===${input}`);
    await web.insertText(text);
    await click('[role=option][data-result-id="' + name + '"]');
    await wait('!document.querySelector("[role=option]")');
  };
  const cm = query("[data-source-file] .cm-content");
  const checkDirectEditor = async () => {
    await wait(`${cm}?.isContentEditable && ${query("[data-source-file] .cm-lineNumbers")}`);
    assert.equal(await evaluate(`!!${query("[data-source-mode], [data-source-preview]")}`), false);
  };
  // Sample actual visible bodies. A hidden editor or a PDF reader without a
  // painted canvas must not count as a ready preview.
  const switchPreview = async (name, selector, text = name) => {
    await evaluate(`{
      window.previewFrames = { blank: 0, label: 0, frames: 0 };
      const sample = () => {
        const body = document.querySelectorAll(
          "[data-active-note] .cm-content, [data-note-preview] h1, iframe[title=export-preview], [data-table-preview] table, canvas[data-pdf-page], [data-office-preview] iframe, [data-file-unavailable]"
        );
        const visible = el => el.checkVisibility({visibilityProperty:true, opacityProperty:true}) &&
          el.clientHeight > 0 && (el.closest('[data-slot=resizable-panel]')?.clientWidth ?? 1) > 0;
        const counts = window.previewFrames;
        counts.frames++;
        if (!Array.from(body).some(visible)) counts.blank++;
        if (document.querySelector("[data-preview-progress][role=status]")) counts.label++;
        counts.frame = requestAnimationFrame(sample);
      };
      sample();
    }`);
    await open(name, text);
    await wait(`!${query("[data-preview-switch]")} &&
      ${query("[data-file-name]")}?.textContent===${JSON.stringify(path.basename(name))} &&
      ${query(selector)}?.checkVisibility({visibilityProperty:true, opacityProperty:true})`);
    const frames = await evaluate("cancelAnimationFrame(window.previewFrames.frame); window.previewFrames");
    assert.ok(frames.frames && !frames.blank && !frames.label, name + " " + JSON.stringify(frames));
  };
  web.debugger.attach();
  try {
    await web.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await wait(`${query(".cm-content")}?.textContent.includes("Start here")`);
    win.hide();
    // The Markdown viewport uses a single overlay scrollbar. CodeMirror owns both native axes.
    const area = '[data-slot="scroll-area"]:has(.cm-content)';
    const track = query(area + ' > [data-orientation="vertical"]');
    const viewport = query(area + ' > [data-slot="scroll-area-viewport"]');
    await wait(track);
    const trackSize = await evaluate(`${track}.offsetWidth`);
    assert.ok(trackSize > 0);
    assert.equal(await evaluate(`${viewport}.offsetWidth - ${viewport}.clientWidth`), 0);
    // Simulate content widening after render, without resizing the window or scrolling first.
    const content = query(area + ' [data-slot="scroll-area-content"]');
    const horizontal = query(area + ' > [data-orientation="horizontal"]');
    await evaluate(`${content}.style.width = "200%"`);
    await wait(horizontal);
    assert.equal(await evaluate(`${horizontal}.offsetHeight`), trackSize);
    await evaluate(`${content}.style.removeProperty("width")`);
    await wait(`!${horizontal}`);

    await open("memo.txt", "searchneedle");
    await wait(`${cm}?.textContent.includes("searchneedle") && getSelection()?.toString()==="searchneedle"`);
    await checkDirectEditor();
    await web.insertText("changed");
    await wait(cm + '.textContent.includes("changed")');
    await open("data.json");
    await wait(cm + '?.textContent.includes("123")');
    await checkDirectEditor();
    for (let i = 0; i < 60 && !readFileSync(file("memo.txt"), "utf8").includes("changed"); i++) await delay(50);
    assert.equal(readFileSync(file("memo.txt"), "utf8"), "\uFEFFhello\r\nchanged\r\n");
    await open("source.ts", "const secret");
    await wait(cm + '?.textContent.includes("secret")');
    await wait(`${query("[data-file-name]")}?.textContent==="source.ts"`);
    await checkDirectEditor();
    const symbol = query("[data-source-symbol]");
    await wait(`${symbol}?.dataset.sourceSymbol === "function"`);
    await wait(`${symbol}?.textContent === "parseCore" && getSelection()?.toString() === "const secret"`);
    await click("[data-source-symbol]");
    await wait(`document.activeElement === ${cm} && getSelection().isCollapsed &&
      getSelection().anchorNode?.parentElement.closest(".cm-line") === ${cm}.firstElementChild`);
    await open("articles.js");
    await wait(`${cm}?.textContent.includes("articles")`);
    assert.equal(await evaluate(`!!${symbol}`), false);
    const editor = query("[data-source-file] .cm-editor");
    const gutter = query("[data-source-file] .cm-gutters");
    const keyword = query("[data-source-file] .cm-line span");
    const verifyTheme = async (mode) => {
      await evaluate(`window.api.theme.set(${JSON.stringify(mode)})`);
      await wait(`getComputedStyle(${editor}).colorScheme === ${JSON.stringify(mode)}`);
      await wait(`${keyword}?.textContent === "const"`);
      await checkDirectEditor();
      const surface = await evaluate(`getComputedStyle(document.body).backgroundColor`);
      assert.equal(await evaluate(`getComputedStyle(${editor}).backgroundColor`), surface);
      assert.equal(await evaluate(`getComputedStyle(${gutter}).backgroundColor`), surface);
      const foreground = await evaluate(`getComputedStyle(document.body).color`);
      assert.equal(await evaluate(`getComputedStyle(${cm}).color`), foreground);
      const accent = await evaluate(`getComputedStyle(${keyword}).color`);
      assert.notEqual(accent, foreground);
      // Recolor the workspace without changing source code text or syntax highlighting.
      const inks = () =>
        evaluate(`Array.from(${cm}.querySelectorAll(".cm-line span"), node=>getComputedStyle(node).color)`);
      const before = await inks();
      await evaluate('window.api.theme.setSurface({preset:"mist", custom:"#ABCDEF"})');
      await wait(`getComputedStyle(${editor}).backgroundColor!==${JSON.stringify(surface)}`);
      assert.equal(
        await evaluate(`getComputedStyle(${editor}).backgroundColor===getComputedStyle(${gutter}).backgroundColor`),
        true
      );
      assert.equal(await evaluate(`getComputedStyle(${cm}).color`), foreground);
      assert.deepEqual(await inks(), before);
      await evaluate('window.api.theme.setSurface({preset:"neutral", custom:"#ABCDEF"})');
      await wait(`getComputedStyle(${editor}).backgroundColor===${JSON.stringify(surface)}`);
      return accent;
    };
    const dark = await verifyTheme("dark");
    if (!(await evaluate('matchMedia("(forced-colors: active)").matches'))) {
      const scroller = query("[data-source-file] .cm-scroller");
      await wait(
        `${scroller}.scrollHeight > ${scroller}.clientHeight && ${scroller}.scrollWidth > ${scroller}.clientWidth`
      );
      assert.equal(await evaluate(`${scroller}.offsetWidth - ${scroller}.clientWidth`), trackSize);
      assert.equal(await evaluate(`${scroller}.offsetHeight - ${scroller}.clientHeight`), trackSize);
    }
    await click(".cm-foldOpen");
    await wait(query(".cm-foldPlaceholder"));
    assert.equal(await evaluate(`!!${query(".cm-foldPlaceholder[title], .cm-foldGutter [title]")}`), false);
    await click(".cm-foldPlaceholder");
    await wait(`${cm}.textContent.includes("Item 2")`);
    assert.notEqual(await verifyTheme("light"), dark);
    await evaluate('window.api.theme.set("system")');
    // Keep one search panel and edit the selected match directly.
    await evaluate(`${cm}.focus()`);
    const modifier = process.platform === "darwin" ? "metaKey" : "ctrlKey";
    await evaluate(
      `${cm}.dispatchEvent(new KeyboardEvent("keydown", {key:"f", code:"KeyF", ${modifier}:true, bubbles:true, cancelable:true}))`
    );
    await wait('document.activeElement.matches("[data-source-file] input")');
    await web.insertText("Item");
    const source = query("[data-source-file]");
    await wait(`${source}.innerText.includes("1/2")`);
    await click('[data-source-file] button[aria-label="下一个"]');
    await wait(`${source}.innerText.includes("2/2")`);
    assert.equal(await evaluate(`!!${query("[data-source-file] .cm-search")}`), false);
    await wait(query('[data-source-file] button[aria-label="切换替换"]'));
    await click('[data-source-file] button[aria-label="关闭"]');

    await wait('getSelection()?.toString()==="Item"');
    await web.insertText("Updated");
    await wait(`${cm}.textContent.includes("Updated 2")`);

    await open("grid.csv");
    await wait(`${query("[data-table-preview]")}?.textContent.includes("Hello, world")`);
    await click('[data-source-mode="edit"]');
    await wait(cm + '?.textContent.includes("001")');
    await click('[data-source-mode="preview"]');
    await wait(query("[data-table-preview]"));
    await open("grid.csv", "Hello, world");
    await wait(`${cm}?.isContentEditable && getSelection()?.toString()==="Hello, world"`);
    await web.insertText("Edited, cell");
    await click('[data-source-mode="preview"]');
    await wait(`${query("[data-table-preview]")}?.textContent.includes("Edited, cell")`);
    await open("tabs.tsv");
    await wait(`document.querySelectorAll("[data-table-preview] td").length===6`);
    await click('[data-source-mode="edit"]');
    await wait(`${cm}?.isContentEditable`);
    await click('[data-source-mode="preview"]');
    await wait(query("[data-table-preview]"));
    await open("web.html");
    await wait(cm + '?.textContent.includes("danger")');
    await click('[data-source-mode="preview"]');
    await wait(`${query("[data-static-html]")}?.srcdoc.includes("Static example")`);
    assert.equal(await evaluate(query("[data-static-html]") + ".srcdoc.includes('invalid.test')"), false);
    assert.equal(await evaluate(query("[data-static-html]") + ".srcdoc.includes('::-webkit-scrollbar-thumb')"), true);
    await renderedFrame("Static example");
    await open("example.HTM");
    await wait(cm + '?.textContent.includes("Example page")');
    await click('[data-source-mode="preview"]');
    await wait(`${query("[data-static-html]")}?.srcdoc.includes("Example page")`);
    await open("post.mdx");
    await wait(cm + '?.textContent.includes("Widget")');
    await click('[data-source-mode="preview"]');
    await wait(`${query("[data-static-mdx] h1")}?.textContent==="Post title"`);
    await open("start.markdown");
    await wait(`${query("[data-active-note] .cm-content")}?.textContent.includes("Start here")`);
    await switchPreview("grid.csv", "[data-table-preview] td");
    await switchPreview(pdfPath, "[data-pdf-page]", "book.pdf");
    await switchPreview("read.docx", "[data-office-preview] iframe");
    await renderedFrame("Local Sample");
    await switchPreview("multi.xlsx", "[data-table-preview] td");
    await switchPreview("tabs.tsv", "[data-table-preview] td");
    await switchPreview("read.docx", "[data-office-preview] iframe");
    await renderedFrame("Local Sample");
    await switchPreview("start.markdown", "[data-active-note] .cm-content");
    await click("button:has(.lucide-eye)");
    await wait(`${query("[data-note-preview] h1")}?.clientWidth > 0`);
    await switchPreview(pdfPath, "[data-pdf-page]", "book.pdf");
    await switchPreview("start.markdown", "[data-note-preview] h1");
    await click("[data-file-more-trigger]");
    await click('[data-file-more-menu] [role="menuitemcheckbox"]');
    await wait(`${query("iframe[title=export-preview]")}?.clientHeight > 0`);
    await switchPreview(pdfPath, "[data-pdf-page]", "book.pdf");
    await switchPreview("start.markdown", "iframe[title=export-preview]");
    await wait(`${query("iframe[title=export-preview]")}?.contentDocument?.body?.textContent.includes("Start here")`);
    await switchPreview(pdfPath, "[data-pdf-page]", "book.pdf");
    await wait(query('canvas[data-pdf-page="1"]'));
    await wait(`${query(".pdf-text")}?.textContent.includes("First page")`);
    // With both sidebars at their widest, the editor has about 449px at the minimum window size.
    const nav = query("[data-file-breadcrumbs]");
    const toolbar = query("main [data-workspace-toolbar]");
    await evaluate(nav + '.parentElement.style.width = "449px"');
    await wait(`${nav}.getBoundingClientRect().top >= ${toolbar}.getBoundingClientRect().bottom`);
    await wait(
      `${query("[data-file-stem]")}.clientWidth > 0 && ${query("[data-file-name]")}.getBoundingClientRect().right <= ${nav}.getBoundingClientRect().right`
    );
    await evaluate(`{
      window.blankPage = false;
      window.watchPage = new MutationObserver(() => {
        if (!document.querySelector("[data-pdf-reader] canvas[data-pdf-page]")) window.blankPage = true;
      });
      window.watchPage.observe(document.querySelector("[data-pdf-reader]"), { childList: true });
    }`);
    await click('button[aria-label="下一页"]');
    await wait(`${query(".pdf-text")}?.textContent.includes("Second page")`);
    await evaluate(nav + '.parentElement.style.removeProperty("width")');
    await wait(`${nav}.getBoundingClientRect().right <= ${toolbar}.getBoundingClientRect().left`);
    const width = await evaluate(query("[data-pdf-page]") + ".width");
    await click('button[aria-label="放大"]');
    await wait(query("[data-pdf-page]") + "?.width>" + width);
    assert.equal(await evaluate("window.watchPage.disconnect(); window.blankPage"), false);

    for (const ext of ["xml", "yaml", "yml"]) {
      await open("plain." + ext);
      await wait(cm + '?.textContent.includes("localtext")');
      await checkDirectEditor();
    }
    for (const ext of ["xls", "xlsx", "ods"]) {
      await open("multi." + ext);
      await wait(`${query("[data-table-preview] td")}?.textContent==="First sheet"`);
      await evaluate(
        `(()=>{const el=${query("[data-table-preview] select")};el.value="1";el.dispatchEvent(new Event("change",{bubbles:true}));})()`
      );
      await wait(`${query("[data-table-preview] td")}?.textContent==="Second sheet"`);
    }
    const changed = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(changed, xlsx.utils.aoa_to_sheet([["Fresh value"]]), "Refreshed");
    write("multi.ods", xlsx.write(changed, { type: "buffer", bookType: "ods" }));
    await wait(`${query("[data-table-preview] td")}?.textContent==="Fresh value"`);
    await switchPreview("broken.xls", "[data-file-unavailable]");
    await switchPreview("multi.ods", "[data-table-preview] td");
    assert.equal(await evaluate(`${query("[data-table-preview] td")}.textContent`), "Fresh value");
    await switchPreview("pages.csv", "[data-table-preview] td");
    await click('[data-table-preview] button[aria-label="下一页"]');
    await wait(`${query("[data-table-preview] tbody th")}?.textContent==="101"`);
    write("pages.csv", "Changed,value\nTest,value");
    await wait(`${query("[data-table-preview] td")}?.textContent==="Changed"`);
    assert.equal(await evaluate(`${query("[data-table-preview] tbody th")}.textContent`), "1");
    for (const ext of documents) {
      const name = "read." + ext;
      await open(name);
      const frame = query('[data-office-preview] iframe[aria-label="' + name + '"]');
      await wait(frame + '?.srcdoc.includes("Local Sample")');
      assert.equal(await evaluate(frame + '.getAttribute("sandbox")'), "");
      await renderedFrame("Local Sample");
    }
    for (const name of ["broken.pdf", "broken.docx", "broken.xls", "backup.zip", "bad.txt"]) {
      await open(name);
      await wait(`${query("[data-file-unavailable]")}?.textContent.includes(${JSON.stringify(name)})`);
      await wait(query("[data-file-unavailable] button"));
      assert.equal(await evaluate(`${query("[data-file-name]")}.textContent`), name);
    }
    assert.equal(readFileSync(file("articles.js"), "utf8"), script.replace("Item 2", "Updated 2"));
    assert.equal(readFileSync(file("grid.csv"), "utf8"), 'name,score\r\n"Edited, cell",001\r\n');
    assert.deepEqual(unexpected, []);
    assert.deepEqual(readFileSync(file("bad.txt")), Buffer.from([255, 0, 1]));
    console.log("Desktop document smoke passed");
  } finally {
    web.debugger.detach();
  }
}

function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Document smoke timed out")), 90000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_event, win) => {
  win.setFocusable(false);
  win.setOpacity(0);
  win.webContents.on("console-message", (details) => {
    if (details.level === "error" || details.level === "warning") console.warn(details.message.slice(0, 280));
  });
  win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
