// Exercise actual repository operations only in a throwaway workspace and Electron profile.
import { app } from "electron";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-git-")));
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
process.env.HOME = root;
process.env.USERPROFILE = root;
process.env.XDG_CONFIG_HOME = root;
const workspace = path.join(root, "工作区");
const file = "写作计划.md";
const start = path.join(workspace, file);
const before =
  "# 写作计划\n\n本周整理前两次访谈的录音。\n\n## 校对\n\n逐篇标记引用来源，检查人名和日期。\n\n## 发布\n\n周五完成文章初稿。\n";
const staged = before.replace("前两次", "前三次").replace("周五", "周四");
const working = staged.replace("录音", "文字记录");
mkdirSync(path.join(workspace, "素材"), { recursive: true });
mkdirSync(path.join(workspace, ".zhiyuan"));
writeFileSync(path.join(workspace, ".zhiyuan", "private.md"), "private");
writeFileSync(start, before);
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
async function test(win) {
  const web = win.webContents;
  win.setIgnoreMouseEvents(true);
  win.setSize(1000, 650);
  win.setFocusable(false);
  win.setOpacity(0);
  web.setBackgroundThrottling(false);
  const js = (code) => web.executeJavaScript(code);
  const find = (s) => "document.querySelector(" + JSON.stringify(s) + ")";
  const wait = async (check, msg) => {
    for (let n = 0; n < 180; n++) {
      if (await check()) return;
      await delay(40);
    }
    throw Error(
      "Timed out: " + msg + " " + (await js("document.querySelector('[data-git-workspace] [role=alert]')?.textContent"))
    );
  };
  const has = (selector) => wait(() => js("!!" + find(selector)), selector);
  const click = async (selector) => {
    await has(selector);
    await js(find(selector) + ".click()");
  };
  const shot = async (name) => {
    if (!process.env.ZHIYUAN_SHOTS) return;
    await delay(250);
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
  };
  const commit = async (msg) => {
    await js(
      "(el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el," +
        JSON.stringify(msg) +
        ");el.dispatchEvent(new Event('input',{bubbles:true}))})(" +
        find("[data-git-message]") +
        ")"
    );
    await click("[data-git-save]:enabled");
    await wait(
      () => js(find("[data-git-commit]:enabled") + "?.textContent.includes(" + JSON.stringify(msg) + ")"),
      "saved commit"
    );
    return git("rev-parse", "HEAD").trim();
  };
  await has("[data-active-note] .cm-content");
  await has("[data-collaboration-toggle]");
  await has("[data-git-toggle]:enabled");
  await shot("entry");
  await click("[data-git-toggle]");
  await has("[data-git-state=uninitialized]");
  assert.ok(!existsSync(path.join(workspace, ".git")));
  await click("[data-git-init]:enabled");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await js("document.querySelectorAll('[data-git-file]').length"), 1);
  git("config", "user.name", "林溪");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  await click("[data-git-stage=working]:enabled");
  await click("[data-git-stage=staged]:enabled");
  assert.equal(readFileSync(start, "utf8"), before);
  await click("[data-git-stage=working]:enabled");
  await has("[data-git-stage=staged]:enabled");
  const initial = await commit("记录本周写作计划");
  assert.equal(git("ls-tree", "-r", "--name-only", "-z", "HEAD"), file + "\0");
  await has("[data-git-group=commit] [data-change=A]");
  writeFileSync(start, staged);
  git("add", "--", file);
  writeFileSync(start, working);
  writeFileSync(path.join(workspace, "素材", "摘录.md"), "# 访谈摘录");
  await click("[data-git-refresh]:enabled");
  await click("[data-git-working]:enabled");
  await has("[data-git-group=working] [data-change=M]");
  await click("[data-git-group=staged] [data-change=M]");
  await has("[data-git-stage=staged]:enabled");
  const text = async (col) => {
    const selector = ".cm-merge-" + col + " .cm-content";
    await has(selector);
    return js(find(selector) + ".cmTile.root.view.state.doc.toString()");
  };
  assert.equal(await text("a"), before);
  assert.equal(await text("b"), staged);
  assert.equal(await js(find("[data-git-working]") + ".lastElementChild.textContent"), "2");
  await shot("git-working");
  await click("[data-git-group=working] [data-change=M]");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await text("a"), staged);
  assert.equal(await text("b"), working);
  const latest = working + "\n继续写作。\n";
  writeFileSync(start, latest);
  await click("[data-git-stage=working]:enabled");
  await has("[data-git-workspace] [role=alert]");
  assert.equal(git("show", ":" + file), staged);
  await click("[data-git-refresh]:enabled");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await text("b"), latest);
  const second = await commit("调整访谈范围和初稿日期");
  assert.equal(git("show", "HEAD:" + file), staged);
  assert.equal(readFileSync(start, "utf8"), latest);
  await click("[data-git-commit='" + initial + "']");
  await has("[data-git-group=commit] [data-change=A]");
  await click("[data-git-commit='" + second + "']");
  await has("[data-git-group=commit] [data-change=M]");
  await has("[data-comparison] .cm-merge-b .cm-content");
  assert.equal(await text("a"), before);
  assert.equal(await text("b"), staged);
  assert.equal(await js("document.querySelectorAll('[data-git-file]').length"), 1);
  assert.equal(await js("document.querySelectorAll('[role=dialog] [data-comparison]').length"), 0);
  await js('window.api.theme.set("light")');
  await shot("git-history");
  await click("[data-git-back]");
  await wait(() => js("!document.querySelector('[data-git-workspace]')"), "return");
  await wait(() => js("document.activeElement?.matches('[data-git-toggle]')"), "restore keyboard focus");
  await click("[data-collaboration-toggle]");
  await has("[data-review-workspace]");
  assert.equal(await js("document.querySelectorAll('[data-history-task]').length"), 0);
  assert.equal(git("rev-list", "--count", "HEAD").trim(), "2");
  console.log(
    "Passed Git entry, init, private archive exclusion, stage, unstage, commit, working/index/history comparisons and isolated collaboration."
  );
}
function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Git smoke timed out")), 48000).unref();
app.once("browser-window-created", (_e, win) => {
  win.setFocusable(false);
  win.setOpacity(0);
  win.webContents.once("did-finish-load", () => test(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
