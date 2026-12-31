// Run the production editor against a temporary profile and a virtualized, nested note list.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard } from "electron";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-search-")));
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
const workspace = path.join(root, "workspace");
const start = path.join(workspace, "start.md");
const folder = path.join(workspace, "旅行", "京都", "散步");
const target = path.join(folder, "末尾.md");
const outside = path.join(workspace, "旅行集.md");
const content = "清晨沿河步行。\n".repeat(160) + "深处的文字";
mkdirSync(folder, { recursive: true });
// Expanding this folder switches the tree to virtual scrolling.
for (let n = 0; n < 80; n++) mkdirSync(path.join(workspace, "资料", String(n)), { recursive: true });
writeFileSync(start, "# 开始阅读\n\n" + "继续读到这一行。\n".repeat(140));
writeFileSync(outside, "深处的文字");
writeFileSync(path.join(workspace, "资料", "记录.csv"), "name,count\nA,23\n");
writeFileSync(target, content);
// Newer siblings should put the target outside the initially rendered rows.
await delay(50);
for (let n = 0; n < 260; n++) writeFileSync(path.join(folder, n + ".md"), "旅行手记");
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  const directory = path.join(root, key);
  mkdirSync(directory);
  app.setPath(key, directory);
}
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

async function exercise(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  win.setIgnoreMouseEvents(true);
  web.setBackgroundThrottling(false);
  let copiedPath;
  clipboard.writeText = (value) => {
    copiedPath = value;
  };
  const evaluate = (expression) => web.executeJavaScript(expression);
  const wait = async (expression) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await evaluate("Boolean(" + expression + ")")) return;
      await delay(50);
    }
    throw new Error("Timed out waiting for " + expression);
  };
  const click = async (expression) => {
    await wait(expression);
    await evaluate("(" + expression + ").click()");
  };
  const row = (name) => "document.querySelector(" + JSON.stringify('button[data-folder-id="' + name + '"]') + ")";
  const mouse = async (name, type, button = "left", offsetX = 0) => {
    const target = row(name);
    await wait(target);
    const point = await evaluate(`(() => {
      const element = ${target};
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return {x, y, available: element.contains(document.elementFromPoint(x, y))};
    })()`);
    // The native context menu may already cover the row on right-button release.
    if (type === "mousePressed") assert(point.available, "Folder obscured: " + name);
    const buttons = type === "mouseReleased" ? 0 : button === "right" ? 2 : 1;
    await web.debugger.sendCommand("Input.dispatchMouseEvent", {
      type,
      x: point.x + offsetX,
      y: point.y,
      button,
      buttons,
      clickCount: 1
    });
    await delay(100);
  };
  const input = "document.querySelector('input[role=\"combobox\"]')";
  const options = 'document.querySelectorAll("[role=option]")';
  const keyPress = async (key, code) => {
    for (const type of ["keyDown", "keyUp"]) {
      await web.debugger.sendCommand("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
    }
  };
  win.focus();
  web.focus();
  web.debugger.attach();
  try {
    await web.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await wait('document.querySelector(".cm-content")?.textContent.includes("开始阅读")');
    // Keep physical pointer movements out of the emulated drag while the destination expands.
    win.hide();
    await wait(row("旅行"));
    await wait(row("资料") + "?.querySelector('[data-filtered-count]')?.textContent==='0/1'");
    assert.ok(await evaluate(row("资料") + ".getAttribute('aria-label').includes('资料')"));
    const selectedName = 'document.querySelector("[data-note-item] button[aria-current=true]")?.textContent';
    await wait(selectedName + '?.includes("start")');
    await delay(450);
    const editor = 'document.querySelector("[data-active-note] .cm-content").cmTile.root.view';
    await evaluate(`{window.originalEditor=${editor}; window.originalEditor.dispatch({selection:{anchor:2,head:5}});}`);
    await menus.open("[data-active-note] .cm-content .cm-line");
    await wait("document.querySelector('[data-editor-action=copy]')");
    await menus.dismiss();
    const edits = [];
    // Exercise native command routing without touching the machine clipboard.
    const actions = ["copy", "cut", "paste"];
    const native = Object.fromEntries(actions.map((action) => [action, web[action]]));
    for (const action of actions) web[action] = () => edits.push(action);
    try {
      for (const action of actions) {
        await menus.open("[data-active-note] .cm-content", true);
        await menus.choose("[data-editor-action=" + action + "]");
        assert.equal(await evaluate("window.originalEditor.hasFocus"), true);
      }
      assert.deepEqual(edits, actions);
      await menus.open("[data-active-note] .cm-content", true);
      await evaluate("window.originalEditor.dispatch({selection:{anchor:8,head:11}})");
      await menus.choose("[data-editor-action=cut]");
      assert.deepEqual(edits, actions, "a changed selection invalidates the original menu");
    } finally {
      Object.assign(web, native);
    }
    await menus.open("[data-active-note] .cm-content", true);
    await menus.choose("[data-editor-action=selectAll]");
    await wait("window.originalEditor.state.selection.main.to===window.originalEditor.state.doc.length");
    await evaluate("window.originalEditor.dispatch({selection:{anchor:2,head:5}})");
    const scroller = "window.readingPane";
    await evaluate(`{
      let pane=window.originalEditor.scrollDOM;
      while (pane && (pane.scrollHeight<=pane.clientHeight || !/auto|scroll/.test(getComputedStyle(pane).overflowY))) pane=pane.parentElement;
      window.readingPane=pane;
    }`);
    await evaluate(scroller + ".scrollTop = 280");
    await delay(80);
    const top = await evaluate(scroller + ".scrollTop");
    assert.ok(top > 100);
    const neighbor = await evaluate(`(()=>{
      const selected=document.querySelector("[data-note-item] button[aria-current=true]").closest("[data-note-item]");
      const other=selected.previousElementSibling??selected.nextElementSibling;
      return other.dataset.index;
    })()`);
    await menus.open("[data-note-item][data-index='" + neighbor + "'] button");
    await menus.dismiss();
    await menus.open("[data-file-name]");
    await wait('document.querySelector("[role=menu]")?.innerText.includes("重命名")');
    await menus.dismiss();
    assert.ok(await evaluate(selectedName + '?.includes("start")'));
    assert.ok(await evaluate(editor + "===window.originalEditor"));
    assert.equal(await evaluate(editor + ".state.selection.main.from"), 2);
    assert.equal(await evaluate(editor + ".state.selection.main.to"), 5);
    assert.equal(await evaluate(scroller + ".scrollTop"), top);
    // A context click outside a multiple selection only targets that row, even after Escape.
    const active = "[data-note-item] button[aria-current=true]";
    const other = "[data-note-item][data-index='" + neighbor + "'] button";
    await evaluate(
      `document.querySelector(${JSON.stringify(other)}).dispatchEvent(new MouseEvent("click",{bubbles:true,metaKey:true}))`
    );
    const third = await evaluate(`(()=>{
      const second=document.querySelector(${JSON.stringify(other)}).closest("[data-note-item]");
      const third=[second.previousElementSibling,second.nextElementSibling].find(row=>row && !row.querySelector("button[aria-current=true]"));
      return third.dataset.index;
    })()`);
    await menus.open("[data-note-item][data-index='" + third + "'] button");
    await wait('document.querySelector("[data-menu-copy-path]")');
    await menus.dismiss();
    await menus.open(active);
    await wait('document.querySelector("[role=menu]")?.innerText.includes("删除 2 个文件")');
    await menus.dismiss();
    await click("document.querySelector(" + JSON.stringify(active) + ")");
    const arrow = (name) => row(name) + '.parentElement.querySelector("button[aria-label]")';
    const folderRows = 'Array.from(document.querySelectorAll("button[data-folder-id]"))';
    const columns = (name) =>
      evaluate(`(button => {
        const rect = selector => button.querySelector(selector).getBoundingClientRect();
        return [rect("svg").left, rect(".truncate").left, rect(".tabular-nums").right];
      })(${row(name)})`);
    assert.deepEqual(await columns(""), await columns("旅行"), "Align the pinned workspace row with top-level folders");
    assert.equal(await evaluate("!!" + arrow("")), false);

    // Crossing between the name and the arrow keeps a single highlight across the row.
    const hover = async (target) => {
      const point = await evaluate(`(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      })(${target})`);
      await web.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await wait(target + '.matches(":hover")');
    };
    const background = (element) => evaluate(`getComputedStyle(${element}).backgroundColor`);
    const folderRow = row("旅行") + ".parentElement";
    await hover('document.querySelector("[data-settings-toggle]")');
    await wait("document.querySelector('[data-action-hint] kbd')?.textContent.length");
    await hover('document.querySelector("[data-collaboration-toggle]")');
    await wait("document.querySelector('[data-action-hint]')?.textContent.includes('协作')");
    await hover(row("旅行"));
    const highlight = await background(folderRow);
    const clear = await background(arrow("旅行"));
    assert.notEqual(highlight, clear);
    await hover(arrow("旅行"));
    assert.equal(await background(folderRow), highlight);
    assert.equal(await background(arrow("旅行")), clear);
    await hover(row("旅行"));
    assert.equal(await background(folderRow), highlight);

    // Only the arrow toggles the branch. Selection leaves both open and closed branches alone.
    await click(arrow("旅行"));
    await wait(row("旅行/京都"));
    assert(await evaluate(row("") + '.matches("[aria-current=true]")'));
    await mouse("旅行", "mousePressed");
    await mouse("旅行", "mouseReleased");
    await wait(row("旅行") + '.matches("[aria-current=true]")');
    assert(await evaluate(arrow("旅行") + '.matches("[aria-expanded=true]")'));
    assert(await evaluate("!!" + row("旅行/京都")));
    await click(arrow("旅行"));
    await wait("!" + row("旅行/京都"));
    await mouse("旅行", "mousePressed");
    await mouse("旅行", "mouseReleased");
    assert(await evaluate("!" + row("旅行/京都")));
    await keyPress("ArrowRight", 39);
    await wait(row("旅行/京都"));
    await keyPress("ArrowRight", 39);
    await wait("document.activeElement === " + row("旅行/京都"));
    await keyPress("ArrowLeft", 37);
    await wait("document.activeElement === " + row("旅行"));
    await keyPress("ArrowLeft", 37);
    await wait("!" + row("旅行/京都"));

    // Jump to the end and back after expanding a large folder, without losing keyboard focus.
    await mouse("资料", "mousePressed");
    await mouse("资料", "mouseReleased");
    assert(await evaluate(arrow("资料") + '.matches("[aria-expanded=false]")'));
    await keyPress("ArrowRight", 39);
    await wait(folderRows + '.some(el => el.dataset.folderId.startsWith("资料/"))');
    assert(await evaluate("document.activeElement === " + row("资料")));
    await keyPress("End", 35);
    await wait("document.activeElement === " + folderRows + ".at(-1)");
    await keyPress("Home", 36);
    await wait("document.activeElement === " + row(""));
    await wait(row("资料"));
    await keyPress("ArrowDown", 40);
    await wait("document.activeElement === " + folderRows + "[1]");
    await click(arrow("资料"));
    await click(row(""));

    // Create a child, then immediately reuse the sidebar. A stale dialog backdrop would swallow this drag.
    await mouse("旅行", "mousePressed", "right");
    await mouse("旅行", "mouseReleased", "right");
    await click(
      'Array.from(document.querySelectorAll("[role=menuitem]")).find(item => item.textContent.includes("新建子文件夹"))'
    );
    await wait('document.activeElement.matches("[role=dialog] input")');
    await web.insertText("备份");
    await evaluate(
      'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }))'
    );
    assert(await evaluate('document.activeElement.matches("[role=dialog] input")'));
    await keyPress("Enter", 13);
    await wait('!document.querySelector("[role=dialog],[data-slot=dialog-overlay]")');
    await wait(row("旅行/备份"));
    const created = path.join(workspace, "旅行", "备份");
    assert(existsSync(created));
    await mouse("旅行/备份", "mousePressed");
    // Cross the drag activation threshold before entering the destination row.
    await mouse("旅行/备份", "mouseMoved", "left", 12);
    await mouse("旅行/京都", "mouseMoved");
    await wait(row("旅行/京都/散步"));
    await mouse("旅行/京都/散步", "mouseMoved");
    await mouse("旅行/京都/散步", "mouseReleased");
    await wait(row("旅行/京都/散步/备份"));
    assert(existsSync(path.join(folder, "备份")));
    assert(!existsSync(created));
    await click(row("旅行"));
    await wait('document.querySelector("[data-selected-folder]")?.dataset.folderId === "旅行"');
    await evaluate(input + ".focus()");
    await web.debugger.sendCommand("Input.imeSetComposition", { text: "shenchu", selectionStart: 7, selectionEnd: 7 });
    await delay(150);
    assert.equal(await evaluate(options + ".length"), 0);
    await web.insertText("深处的文字");
    await wait(options + ".length === 2");
    await menus.open('[data-result-id="旅行集.md"]');
    await menus.choose("[data-menu-copy-path]");
    await wait("document.activeElement===" + input);
    assert.equal(copiedPath, "旅行集.md");
    assert.equal(await evaluate(input + ".value"), "深处的文字");
    assert.equal(await evaluate(options + ".length"), 2);
    await menus.open("input[role=combobox]", true);
    await menus.dismiss();
    await wait("document.activeElement===" + input);
    assert.equal(await evaluate(input + ".value"), "深处的文字");
    await click('Array.from(document.querySelectorAll("button")).find(button => button.textContent === "当前目录")');
    await wait(options + ".length === 1 && " + options + '[0].dataset.resultId === "旅行/京都/散步/末尾.md"');
    assert.match(await evaluate(options + "[0].textContent"), /第 161 行/);
    await keyPress("Enter", 13);
    await wait('window.getSelection().toString() === "深处的文字"');
    await wait('document.querySelector("[data-selected-folder]")?.dataset.folderId === "旅行/京都/散步"');
    await wait(
      'Array.from(document.querySelectorAll("[data-note-item]")).some(row => row.textContent.includes("末尾"))'
    );
    await wait("((y) => y > 0 && y < innerHeight)(window.getSelection().getRangeAt(0).getBoundingClientRect().top)");
    assert.equal(readFileSync(target, "utf8"), content);

    await web.insertText("新草稿");
    await evaluate(input + ".focus()");
    await web.insertText("新草稿");
    await wait(options + ".length === 1 && " + options + '[0].dataset.resultId === "旅行/京都/散步/末尾.md"');
    await keyPress("Escape", 27);
    await wait(input + '.value === ""');
    await evaluate(input + ".focus()");
    await web.insertText("深处的文字");
    await wait(
      options +
        ".length === 1 && " +
        options +
        '[0].dataset.resultId === "旅行集.md" && !document.body.innerText.includes("正在搜索")'
    );
    assert.equal(readFileSync(outside, "utf8"), "深处的文字");
    await keyPress("Escape", 27);
    await wait(input + '.value === ""');

    // Changing the list scope must not replace the open file or its breadcrumbs.
    const folders = 'document.querySelectorAll("[data-breadcrumb-folder] button")';
    const current = 'document.querySelector("[data-file-breadcrumbs] [aria-current=page]")';
    assert.deepEqual(await evaluate(`Array.from(${folders}, item => item.textContent)`), ["旅行", "京都", "散步"]);
    const nav = 'document.querySelector("[data-file-breadcrumbs]")';
    const overflow = 'document.querySelector("[data-breadcrumb-menu] button")';
    await evaluate(nav + '.style.maxWidth = "130px"');
    await click(overflow);
    await click('Array.from(document.querySelectorAll("[role=menuitem]")).find(item => item.textContent === "旅行")');
    await wait(row("旅行") + '?.hasAttribute("data-selected-folder")');
    await evaluate(nav + '.style.removeProperty("max-width")');
    await wait("!" + overflow);
    await click(folders + "[1]");
    await wait(row("旅行/京都") + '?.hasAttribute("data-selected-folder")');
    assert.equal(await evaluate(current + ".textContent"), "末尾.md");
    const scope = 'document.querySelector(`button[aria-label="含子目录"]`)';
    await click(scope);
    await wait(scope + '.ariaPressed === "false"');
    await click(current);
    await wait(row("旅行/京都/散步") + '?.hasAttribute("data-selected-folder")');
    await wait(
      'Array.from(document.querySelectorAll("[data-note-item]")).some(row => row.textContent.includes("末尾"))'
    );
    assert.equal(await evaluate(current + ".textContent"), "末尾.md");
    // A system file-open event must also change panes when the same workspace is already open.
    for (const [entry, filePath, title, folderId] of [
      ["git-toggle", outside, "旅行集", ""],
      ["collaboration-toggle", target, "末尾", "旅行/京都/散步"],
      ["knowledge-entry", start, "start", ""]
    ]) {
      await click('document.querySelector("[data-' + entry + ']")');
      await wait('!document.querySelector("[data-workspace-mode=files]")');
      web.send("workspace:external-open", { workspacePath: workspace, filePath });
      await wait('document.querySelector("[data-workspace-mode=files]")');
      await wait(row(folderId) + '?.hasAttribute("data-selected-folder")');
      await wait(selectedName + "?.includes(" + JSON.stringify(title) + ")");
      await wait(current + "?.textContent === " + JSON.stringify(title + ".md"));
    }
    console.log("Desktop search, long list reveal and external navigation passed");
  } finally {
    web.debugger.detach();
  }
}

function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Search smoke timed out")), 60000).unref();
app.once("browser-window-created", (_event, win) => {
  win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
