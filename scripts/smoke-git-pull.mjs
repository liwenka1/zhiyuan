// Exercise actual repository operations only in a throwaway workspace and Electron profile.
import { itemMenus } from "./menu-fixture.mjs";
import { app } from "electron";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-git-pull-")));
process.env.CODEX_HOME = path.join(root, ".codex");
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
mkdirSync(path.join(workspace, "素材"), { recursive: true });
mkdirSync(path.join(workspace, ".zhiyuan"));
writeFileSync(path.join(workspace, ".zhiyuan", "private.md"), "private");
writeFileSync(start, before);
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
const remote = path.join(root, "remote.git");
const peer = path.join(root, "peer");
const other = (...args) => git("-C", peer, ...args);
const note = "素材/采访安排.md";
const article =
  "# 采访安排\n\n周一先写提纲。\n\n" +
  Array.from({ length: 10 }, (_, i) => "第" + (i + 1) + "场访谈。\n").join("") +
  "\n下午确认时间。\n\n收集素材。\n";
const local = article.replace("周一", "周二").replace("下午", "上午");
const incoming = article.replace("周一", "周三").replace("下午", "晚上");
const setup = (run) => {
  run("config", "user.name", "Writer");
  run("config", "user.email", "writer@example.test");
  run("config", "commit.gpgsign", "false");
};
git("init", "-q", "-b", "main");
setup(git);
writeFileSync(path.join(workspace, note), article);
git("add", "--", file, note);
git("commit", "-qm", "准备访谈计划");
git("init", "-q", "--bare", "-b", "main", remote);
git("remote", "add", "origin", remote);
git("push", "-qu", "origin", "HEAD");
git("clone", "-q", remote, peer);
setup(other);
const publish = (name, text, subject) => {
  writeFileSync(path.join(peer, name), text);
  other("add", "--", name);
  other("commit", "-qm", subject);
  other("push", "-q");
  return other("rev-parse", "HEAD").trim();
};
async function test(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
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
    await shot("pull-timeout");
    console.log(await js("document.body.innerText.slice(-850)"));
    throw Error(
      "Timed out: " +
        msg +
        " " +
        (await js("document.querySelector('[data-workspace-mode=git] [role=alert]')?.textContent"))
    );
  };
  const has = (selector) => wait(() => js("!!" + find(selector)), selector);
  const click = async (selector) => {
    await has(selector);
    await js(find(selector) + ".click()");
  };
  const shot = async (name) => {
    if (!process.env.ZHIYUAN_SHOTS) return;
    // The transparent test window can lose its last rendered surface after reload.
    web.invalidate();
    await delay(250);
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
  };
  const fill = async (s, text) => {
    await has(s);
    await js(
      "(el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el," +
        JSON.stringify(text) +
        ");el.dispatchEvent(new Event('input',{bubbles:true}))})(" +
        find(s) +
        ")"
    );
  };
  const loaded = (text) =>
    wait(
      () =>
        js(
          find("[data-active-note] .cm-content") +
            "?.cmTile.root.view.state.doc.toString().trim() === " +
            JSON.stringify(text.trim())
        ),
      "editor reflects file on disk"
    );
  const clean = () => wait(() => js("!document.querySelector('[data-git-mark]')"), "clean file list");
  const files = () => click("[data-files-toggle]");
  const changes = () => click("[data-git-toggle]:enabled");
  const pull = () => click("[data-git-pull]:enabled");
  const mark = (name, type) => "[data-git-path='" + name + "'][data-git-mark='" + type + "']";
  const push = async () => {
    await click("[data-git-push-trigger]:enabled");
    await click("[data-git-push-confirm]:enabled");
  };
  await loaded(before);
  writeFileSync(path.join(workspace, "新增.md"), "本地草稿");
  writeFileSync(path.join(workspace, note), local);
  await has(mark("新增.md", "A"));
  await has(mark(note, "M"));
  await has(mark("素材", "M"));
  await changes();
  await pull();
  await has("[data-pull-notice=dirty]");
  assert.equal(readFileSync(path.join(workspace, note), "utf8"), local);
  git("restore", "--", note);
  rmSync(path.join(workspace, "新增.md"));
  const changed = before.replace("周五", "周三");
  const tip = publish(file, changed, "提前完成初稿");
  await pull();
  await has("[data-git-commit='" + tip + "']");
  await files();
  await loaded(changed);
  await clean();
  // Edits on the same lines in two clones, plus a clean incoming change.
  writeFileSync(path.join(workspace, note), local);
  git("commit", "-qam", "调整采访时间");
  const head = git("rev-parse", "HEAD").trim();
  writeFileSync(path.join(peer, file), changed + "\n复核。\n");
  other("add", "--", file);
  const theirs = publish(note, incoming, "安排第三次采访");
  await changes();
  await has("[data-git-commit='" + head + "']");
  await fill("[data-git-message]", "暂留的提交说明");
  await has("[data-git-pull]:enabled");
  await has("[data-git-push-trigger]:enabled");
  assert.ok(
    await js(
      find("[data-git-pull]") +
        ".getBoundingClientRect().right <= " +
        find("[data-git-push-trigger]") +
        ".getBoundingClientRect().left"
    )
  );
  await shot("pull-buttons");
  await push();
  await has("[data-pull-notice=outdated]");
  await pull();
  await has("[data-merge-review]");
  await click("[data-use-local]:enabled");
  await click("[data-merge-cancel]:enabled");
  assert.equal(await js(find("[data-git-message]") + ".value"), "暂留的提交说明");
  assert.equal(git("rev-parse", "HEAD").trim(), head);
  assert.equal(git("status", "--porcelain", "-uno"), "");
  assert.equal(readFileSync(path.join(workspace, note), "utf8"), local);
  await pull();
  await has("[data-merge-review]");
  await files();
  await has(mark("素材", "!"));
  await click(mark(note, "!"));
  await has("[data-file-conflict]");
  assert.equal(await js(find("[data-file-conflict]") + ".innerText.includes('<<<<<<<')"), false);
  await shot("pull-files");
  await click("[data-git-open-conflict]");
  await has("[data-merge-file='" + note + "'][aria-current=true]");
  await click("[data-use-local]:enabled");
  await menus.open("[data-merge-automatic='" + file + "']");
  await has("[data-merge-file='" + note + "'][aria-current=true]");
  await menus.choose("[data-menu-diff]");
  await has("[data-merge-review] [aria-busy=false] [data-comparison]");
  assert.ok(await js(find("[data-merge-review] [data-comparison]") + ".textContent.includes('复核')"));
  await menus.open("[data-merge-file='" + note + "']");
  await has("[data-merge-automatic='" + file + "'][aria-current=true]");
  await menus.dismiss();
  await click("[data-merge-file='" + note + "']");
  git("switch", "-qc", "same-commit");
  await has("[data-pull-suspended]");
  await files();
  await clean();
  await loaded(local);
  git("switch", "-q", "main");
  await has(mark(note, "!"));
  await click("[data-git-open-conflict]");
  await has("[data-conflict-text]");
  assert.equal(await js(find("[data-conflict-text]") + ".value"), "周二先写提纲。\n");
  await click("[data-use-remote]:enabled");
  assert.equal(await js(find("[data-conflict-text]") + ".value"), "周三先写提纲。\n");
  await click("[data-use-both]:enabled");
  await shot("pull-review");
  await click("[data-conflict-next]:enabled");
  await fill("[data-conflict-text]", "中午确认时间。");
  await click("[data-conflict-preview]:enabled");
  const result = local.replace("周二先写提纲。", "周二先写提纲。\n周三先写提纲。").replace("上午", "中午");
  await has("[data-conflict-result]");
  assert.ok(await js(find("[data-conflict-result]") + ".clientHeight>innerHeight*.45"));
  assert.equal(await js(find("[data-conflict-result]") + ".textContent"), result);
  await click("[data-conflict-done]:enabled");
  await has("[data-merge-apply]:enabled");
  await files();
  await has("[data-merge-draft]");
  await has(mark(note, "✓"));
  assert.equal(await js(find("[data-merge-draft]") + ".textContent"), result);
  assert.equal(readFileSync(path.join(workspace, note), "utf8"), local);
  await js('localStorage.setItem("language-storage", JSON.stringify({state:{language:"en"}, version:0}))');
  await js('window.api.theme.set("light")');
  const ready = once(web, "did-finish-load");
  web.reload();
  await ready;
  await changes();
  await has("[data-merge-apply]:enabled");
  assert.equal(await js(find("[data-merge-apply]") + ".innerText"), "Apply and stage");
  assert.ok(
    await js(
      "[...document.querySelectorAll('[data-merge-review] button')].every(b=>b.getBoundingClientRect().right<=innerWidth+1 && b.scrollWidth<=b.clientWidth+1)"
    )
  );
  await click("[data-conflict-preview]:enabled");
  assert.equal(await js(find("[data-conflict-result]") + ".textContent"), result);
  await shot("pull-preview");
  await click("[data-merge-apply]:enabled");
  await has("[data-merge-staged]");
  await has("[data-git-save]:enabled");
  await files();
  await has(mark(note, "M"));
  await click(mark(note, "M"));
  await loaded(result);
  await changes();
  await has("[data-git-save]:enabled");
  assert.equal(git("show", ":" + note), result);
  assert.equal(git("show", ":" + file), changed + "\n复核。\n");
  assert.equal(git("rev-parse", "MERGE_HEAD").trim(), theirs);
  await shot("pull-staged");
  await click("[data-git-save]:enabled");
  await wait(() => git("rev-parse", "HEAD").trim() !== head, "merge committed");
  assert.equal(git("log", "-1", "--format=%P").trim(), head + " " + theirs);
  assert.equal(git("rev-parse", "origin/main").trim(), theirs);
  await push();
  const merged = git("rev-parse", "HEAD").trim();
  await has("[data-git-commit='" + merged + "'] [data-git-push=pushed]");
  await files();
  await clean();
  assert.equal(readFileSync(path.join(workspace, note), "utf8"), result);
  // A terminal merge leaves real markers on disk. Resolve them from the file
  // list without opening the Markdown editor on the raw conflict.
  other("pull", "--ff-only", "-q");
  const external = result.replace("中午", "傍晚");
  const externalHead = publish(note, external, "改为晚间访谈");
  writeFileSync(path.join(workspace, note), result.replace("中午", "下午"));
  git("commit", "-qam", "访谈改到下午");
  git("fetch", "-q");
  assert.throws(() => git("merge", "--no-edit", "origin/main"));
  await has(mark(note, "!"));
  await click(mark(note, "!"));
  await has("[data-file-conflict]");
  await click("[data-git-conflict-raw]");
  await wait(
    () => js(find("[data-file-conflict]") + ".textContent.includes('<<<<<<< HEAD')"),
    "raw working tree markers"
  );
  await click("[data-git-open-conflict]");
  await has("[data-git-group=conflicts] [data-git-file][aria-current=true]");
  await click("[data-use-remote]:enabled");
  await click("[data-conflict-done]:enabled");
  await has("[data-merge-staged]");
  assert.equal(git("show", ":" + note), external);
  assert.equal(git("rev-parse", "MERGE_HEAD").trim(), externalHead);
  assert.equal(git("ls-files", "-u"), "");
  await files();
  await loaded(external);
  console.log(
    "Passed local two-clone pull, dirty guard, live decorations, fast-forward, rejected push, cancel, inline conflicts, file navigation, decisions, reload, index, two-parent merge, explicit push and a terminal merge."
  );
}
function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Git smoke timed out")), 75000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_e, win) => {
  win.setFocusable(false);
  win.setOpacity(0);
  win.webContents.once("did-finish-load", () => test(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
