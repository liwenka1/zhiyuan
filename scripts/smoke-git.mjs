// Exercise actual repository operations only in a throwaway workspace and Electron profile.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard } from "electron";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-git-")));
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
  const menus = itemMenus(web);
  let copied;
  clipboard.writeText = (text) => {
    copied = text;
  };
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
  const writeMessage = async (msg) => {
    await js(
      "(el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el," +
        JSON.stringify(msg) +
        ");el.dispatchEvent(new Event('input',{bubbles:true}))})(" +
        find("[data-git-message]") +
        ")"
    );
  };
  const press = async (selector, key) => {
    await has(selector);
    await js(
      `(el=>{ el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", {key: ${JSON.stringify(key)}, bubbles: true, cancelable: true})); })(${find(selector)})`
    );
  };
  const commit = async (msg) => {
    await writeMessage(msg);
    await click("[data-git-save]:enabled");
    await wait(
      () =>
        js(find("[data-git-commit]:enabled") + "?.textContent.includes(" + JSON.stringify(msg.split("\n")[0]) + ")"),
      "saved commit"
    );
    return git("rev-parse", "HEAD").trim();
  };
  await has("[data-active-note] .cm-content");
  await has("[data-collaboration-toggle]");
  await has("[data-git-toggle]:enabled");
  await has("[data-files-toggle][aria-pressed=true]");
  const rememberLayout = async () => {
    await js(`(()=>{
      const shell = document.querySelector("[data-workspace-mode]");
      const panels = shell.querySelector("[data-slot=resizable-panel-group]");
      window.layoutNodes = [panels, ...panels.children, ...shell.querySelectorAll("[data-workspace-nav] button"),
        document.querySelector("[data-titlebar]"), document.querySelector("[data-active-note] .cm-content")];
      window.panelWidths = Array.from(panels.children, p => p.clientWidth);
    })()`);
  };
  const checkLayout = async (mode) => {
    await has("[data-workspace-mode=" + mode + "]");
    await has("[data-" + (mode === "history" ? "collaboration" : mode) + "-toggle][aria-pressed=true]");
    const status = await js(`(()=>{
      const nav = document.querySelector("[data-workspace-nav]");
      const rect = nav.getBoundingClientRect();
      const buttons = Array.from(nav.querySelectorAll("button"));
      const panels = document.querySelector("[data-workspace-mode] [data-slot=resizable-panel-group]");
      return {
        replaced: window.layoutNodes.filter(node=>!node?.isConnected).map(node=>node?.tagName + "." + node?.className),
        widths: Array.from(panels.children,p=>p.clientWidth).join()===window.panelWidths.join(),
        panes: panels.querySelectorAll(":scope > [data-slot=resizable-panel]").length,
        buttons: buttons.length, active: buttons.filter(b=>b.ariaPressed==="true").length,
        visible: buttons.every(b=>{
          const box = b.getBoundingClientRect();
          return box.width >= 23 && box.left>=rect.left-1 && box.right<=rect.right+1 && b.checkVisibility();
        }),
        oldPage: !!document.querySelector("[data-git-back],[data-close-review]"),
        search: document.querySelector("[data-titlebar] input").checkVisibility()
      };
    })()`);
    assert.deepEqual(status, {
      replaced: [],
      widths: true,
      panes: 3,
      buttons: 5,
      active: 1,
      visible: true,
      oldPage: false,
      search: true
    });
  };
  await delay(330);
  await rememberLayout();
  await checkLayout("files");
  await shot("entry");
  await click("[data-git-toggle]");
  await has("[data-git-state=uninitialized]");
  await checkLayout("git");
  assert.ok(!existsSync(path.join(workspace, ".git")));
  await click("[data-git-init]:enabled");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await js("document.querySelector('[data-private-git]') === null"), true);
  assert.equal(existsSync(path.join(workspace, ".gitignore")), false);
  assert.equal(existsSync(path.join(workspace, ".zhiyuan", ".gitignore")), false);
  assert.ok(readFileSync(path.join(workspace, ".git/info/exclude"), "utf8").split(/\r?\n/).includes("/.zhiyuan/"));
  assert.doesNotMatch(git("add", "-A", "--dry-run"), /\.zhiyuan/);
  const exclude = path.join(workspace, ".git/info/exclude");
  const protectedRules = readFileSync(exclude, "utf8");
  await click("[data-settings-toggle]");
  await click("[data-settings-page] [role=tab]:nth-child(5)");
  await has("[data-auto-ignore]:checked:enabled");
  await click("[data-auto-ignore]");
  await has("[data-auto-ignore]:not(:checked):enabled");
  assert.equal(readFileSync(exclude, "utf8"), protectedRules);
  // Simulate manual editing in this disposable repository only.
  writeFileSync(exclude, "# keep\n");
  assert.equal((await js("window.api.git.privacy()")).value.state, "outside");
  assert.match(git("add", "-A", "--dry-run"), /\.zhiyuan/);
  await click("[data-auto-ignore]");
  await has("[data-auto-ignore]:checked:enabled");
  await wait(() => readFileSync(exclude, "utf8") === "# keep\n/.zhiyuan/\n", "re-enabled local exclusion");
  writeFileSync(path.join(workspace, ".gitignore"), "!/.zhiyuan/\n");
  await has("[data-settings-page] [data-private-git=overridden]");
  assert.equal(readFileSync(exclude, "utf8"), "# keep\n/.zhiyuan/\n");
  await has('[data-git-file=".gitignore"]');
  await shot("local-exclusion-conflict");
  rmSync(path.join(workspace, ".gitignore"));
  await wait(() => js("!" + find("[data-private-git]")), "local exclusion warning dismissed");
  await click("[data-settings-toggle]");
  await wait(() => js("!" + find('[data-git-file=".gitignore"]')), "removed ignore file leaves Git list");
  await has("[data-git-stage=working]:enabled");
  git("add", "-f", ".zhiyuan/private.md");
  await has("[data-private-git=tracked]");
  assert.equal(readFileSync(exclude, "utf8"), "# keep\n/.zhiyuan/\n");
  git("rm", "-q", "--cached", ".zhiyuan/private.md");
  await wait(() => js("!" + find("[data-private-git]")), "tracked warning dismissed");
  await wait(() => js("document.querySelectorAll('[data-git-file]').length === 1"), "only the project file remains");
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
  await has("[data-git-sync=untracked]");
  assert.equal(await js("document.querySelectorAll('[data-git-push]').length"), 0);
  const openPush = () => click("[data-git-push-trigger]:enabled");
  const closePreview = () => wait(() => js("!" + find("[data-git-push-panel]")), "push preview closed");
  await openPush();
  await has("[data-git-push-state=noRemote]");
  assert.equal(await js("!!" + find("[data-git-push-confirm]")), false);
  await press("[data-git-push-cancel]", "Escape");
  await closePreview();
  await checkLayout("git");
  const remote = path.join(root, "remote.git");
  git("init", "-q", "--bare", remote);
  git("remote", "add", "origin", remote);
  const fork = path.join(root, "fork.git");
  git("init", "-q", "--bare", fork);
  git("remote", "add", "fork", fork);
  await openPush();
  await has("[data-git-push-select]");
  await has("[data-git-push-confirm]:disabled");
  await js(`(el => {
    el.value = [...el.options].find(o => o.text === "origin").value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })(${find("[data-git-push-select]")})`);
  await has("[data-git-push-confirm]:enabled");
  const upstream = "origin/" + git("branch", "--show-current").trim();
  assert.equal(await js(find("[data-git-push-destination]") + ".textContent"), upstream);
  assert.equal(git("ls-remote", "origin"), "");
  await shot("git-publish");
  await click("[data-git-push-confirm]:enabled");
  await has("[data-git-sync=tracked]");
  await has("[data-git-push=pushed]");
  assert.equal(git("rev-parse", "--abbrev-ref", "@{upstream}").trim(), upstream);
  assert.equal(git("rev-parse", "@{upstream}").trim(), initial);
  assert.equal(git("ls-remote", "fork"), "");
  assert.equal(await js("!!" + find("[data-git-push-trigger]")), false);
  assert.equal(await js(find("[data-git-sync]") + ".textContent"), "已同步");
  await wait(
    () =>
      js(
        `[...document.querySelectorAll("[data-sonner-toast]")].some(el => el.textContent.includes(${JSON.stringify("已推送到 " + upstream)}))`
      ),
    "publish notification"
  );
  if (process.env.ZHIYUAN_SHOTS) {
    await wait(() => js("!" + find("[data-sonner-toast]")), "publish notification dismissed");
  }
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
    const selector = "[data-git-detail] [data-diff-side=" + col + "]";
    await has(selector);
    return js(find(selector) + ".textContent");
  };
  assert.equal(await text("before"), before);
  assert.equal(await text("after"), staged);
  assert.equal(await js(find("[data-git-working]") + ".lastElementChild.textContent"), "2");
  await shot("git-working");
  const selectedRow = "[data-git-file][aria-current=true]";
  // Staging another path must preserve the selected side, its diff and the editor.
  const extra = (area) => "[data-git-group=" + area + "] [data-git-file='素材/摘录.md']";
  const original = "[data-git-group=staged] [data-change=M][aria-current=true]";
  await js("window.visibleDiff = document.querySelector('[data-comparison]')");
  await menus.open(extra("working"));
  await menus.choose("[data-menu-copy-path]");
  await wait(() => copied === "素材/摘录.md", "path of the right-clicked file");
  await has(original);
  await menus.open(extra("working"));
  await has(original);
  await menus.dismiss();
  await has(original);
  for (const area of ["working", "staged"]) {
    await menus.open(extra(area));
    await menus.choose("[data-menu-stage=" + area + "]");
    await has(extra(area === "working" ? "staged" : "working") + ":enabled");
    await has(original);
    assert.equal(await text("after"), staged);
    assert.ok(await js("window.visibleDiff === document.querySelector('[data-comparison]')"));
    assert.equal(git("show", ":" + file), staged);
  }
  // Catch even a one-frame replacement of a file with an empty/loading panel.
  await js(`{
    window.missingDiff = false;
    window.watchDiff = new MutationObserver(() => {
      if (!document.querySelector("[data-comparison], [data-single-result]")) window.missingDiff = true;
    });
    window.watchDiff.observe(document.body, { childList: true, subtree: true });
  }`);
  await press(selectedRow, "ArrowDown");
  await has("[data-git-group=working] [data-change=M][aria-current=true]");
  assert.equal(await text("after"), working);
  await press(selectedRow, "End");
  await has("[data-git-group=working] [data-change=A][aria-current=true]");
  await has("[data-git-detail='素材/摘录.md'] [data-single-result]");
  await press(selectedRow, "Home");
  await has("[data-git-group=staged] [data-change=M][aria-current=true]");
  assert.equal(await text("after"), staged);
  assert.equal(await js("window.watchDiff.disconnect(); window.missingDiff"), false);
  const draft = "调整访谈范围和初稿日期\n\n核对走访计划。\n\n" + "long-unbroken-text".repeat(120) + "\n收尾。";
  const inputHeight = () => js(find("[data-git-message]") + ".clientHeight");
  const initialHeight = await inputHeight();
  await writeMessage(draft);
  await wait(async () => (await inputHeight()) > initialHeight, "composer grows");
  assert.ok((await inputHeight()) < (await js(find("[data-git-message]") + ".scrollHeight")));
  assert.equal(
    await js(`(() => {
    const controls = ["refresh", "message", "save", "history-toggle", "history"];
    const tops = controls.map(name => document.querySelector("[data-git-" + name + "]").getBoundingClientRect().top);
    return tops.every((y, i) => !i || y > tops[i - 1]);
  })()`),
    true
  );
  await press("[data-git-message]", "Escape");
  await checkLayout("git");
  assert.equal(await js(find("[data-git-message]") + ".value"), draft);
  await click("[data-git-composer-toggle]");
  await has("[data-git-composer][hidden]");
  await has("[data-git-composer-toggle] [data-git-draft]");
  await has("[data-git-working][aria-current=true]");
  await shot("git-collapsed");
  assert.equal(await js(find("[data-git-message]") + ".checkVisibility()"), false);
  await has("[data-git-history]:not([hidden])");
  await click("[data-git-history-toggle]");
  await has("[data-git-history][hidden]");
  await click("[data-git-refresh]:enabled");
  await has("[data-git-refresh]:enabled");
  await js("window.navSearch = document.querySelector('[data-titlebar] input');void 0");
  await click("[data-collaboration-toggle]");
  await has("[data-new-task]");
  await checkLayout("history");
  await click("[data-files-toggle]");
  await checkLayout("files");
  await click("[data-git-toggle]");
  await checkLayout("git");
  await has("[data-git-stage=staged]:enabled");
  await has("[data-git-composer-toggle][aria-expanded=false]");
  await has("[data-git-history-toggle][aria-expanded=false]");
  await click("[data-git-composer-toggle]");
  await click("[data-git-history-toggle]");
  await has("[data-git-history]:not([hidden])");
  assert.equal(await js(find("[data-git-message]") + ".value"), draft);
  assert.equal(await js("window.navSearch.isConnected"), true);
  await click("[data-settings-toggle]");
  await has("[data-settings-page]");
  await click("[data-git-toggle]");
  await wait(() => js("!document.querySelector('[data-settings-page]')"), "back to selected changes");
  await checkLayout("git");
  assert.equal(await js(find("[data-git-message]") + ".value"), draft);
  await click("[data-git-group=working] [data-change=M]");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await text("before"), staged);
  assert.equal(await text("after"), working);
  const latest = working + "\n继续写作。\n";
  writeFileSync(start, latest);
  await click("[data-git-stage=working]:enabled");
  await has("[data-workspace-mode=git] [role=alert]");
  assert.equal(git("show", ":" + file), staged);
  await click("[data-git-refresh]:enabled");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await text("after"), latest);
  const second = await commit(draft);
  await has("[data-git-commit='" + second + "'] [data-git-push=pending]");
  await has("[data-git-commit='" + initial + "'] [data-git-push=pushed]");
  assert.equal(await js(find("[data-git-sync]") + ".textContent"), "1 条待推送");
  assert.equal(await inputHeight(), initialHeight);
  assert.equal(git("show", "HEAD:" + file), staged);
  assert.equal(readFileSync(start, "utf8"), latest);
  await click("[data-git-commit='" + initial + "']");
  await has("[data-git-group=commit] [data-change=A]");
  await has("[data-git-detail] [data-single-result]");
  assert.equal(await js(find("[data-record-text] p") + ".textContent"), "记录本周写作计划");
  for (const [action, expected] of [
    ["hash", second],
    ["message", draft]
  ]) {
    await menus.open("[data-git-commit='" + second + "']", action === "hash");
    await menus.choose("[data-menu-" + action + "]");
    await wait(() => copied?.trim() === expected, action);
    await has("[data-git-commit='" + initial + "'][aria-current=true]");
  }
  assert.equal(await js(find("[data-git-push-label]") + ".textContent"), "已推送");
  await js(`{
    window.emptyRevision = false;
    window.watchRevision = new MutationObserver(() => {
      if (!document.querySelector("[data-git-file]") || !document.querySelector("[data-record-summary]") ||
          !document.querySelector("[data-single-result], [data-comparison]")) window.emptyRevision = true;
    });
    window.watchRevision.observe(document.body, { childList: true, subtree: true });
  }`);
  await press("[data-git-commit][aria-current=true]", "ArrowUp");
  await has("[data-git-commit='" + second + "'][aria-current=true]");
  await has("[data-git-group=commit] [data-change=M]");
  await has("[data-git-detail] [data-diff-side=after]");
  assert.equal(await js("window.watchRevision.disconnect(); window.emptyRevision"), false);
  assert.equal(await js(find("[data-git-push-label]") + ".textContent"), "未推送");
  assert.equal(await text("before"), before);
  assert.equal(await text("after"), staged);
  assert.equal(await js("document.querySelectorAll('[data-git-file]').length"), 1);
  assert.equal(await js("document.querySelectorAll('[role=dialog] [data-comparison]').length"), 0);
  await js('window.api.theme.set("light")');
  await click("[data-previous-change]:enabled");
  assert.equal(
    await js("document.querySelectorAll('[data-comparison] [data-diff-side=before] [data-diff-change]').length"),
    2
  );
  assert.equal(await js("document.querySelectorAll('[data-comparison] [data-chunk]').length"), 2);
  await has("[data-git-restore-before]");
  await has("[data-git-restore-after]");
  await shot("git-history");
  await openPush();
  await has("[data-git-push-confirm]:enabled");
  assert.equal(await js(find("[data-git-push-destination]") + ".textContent"), upstream);
  assert.ok(await js(find("[data-git-push-panel]") + ".textContent.includes('推送 1 条提交')"));
  await shot("git-push");
  await click("[data-git-push-cancel]");
  await closePreview();
  assert.equal(git("rev-parse", "@{upstream}").trim(), initial);
  assert.equal(await js("document.querySelectorAll('[data-diff-change=\"1\"][data-highlighted]').length"), 2);
  assert.equal(await js("getComputedStyle(document.querySelector('[data-record-text] p')).whiteSpace"), "normal");
  assert.equal(await js(find("[data-record-text] p") + ".textContent"), draft);
  await click("[data-record-toggle]");
  await has("[data-record-toggle][aria-expanded=true]");
  assert.equal(
    await js(`(() => {
    const e = document.querySelector("[data-record-text]");
    e.scrollTop = e.scrollHeight;
    return e.scrollTop > 0 && e.scrollWidth <= e.clientWidth + 1 &&
      document.querySelector("[data-git-list]").clientHeight > e.clientHeight;
  })()`),
    true
  );
  await click("[data-record-toggle]");
  await has("[data-record-toggle][aria-expanded=false]");
  assert.equal(await js(find("[data-record-text]") + ".scrollTop"), 0);
  assert.equal(await text("after"), staged);
  // A whole file would clobber the extra paragraph. A disjoint hunk can be restored safely.
  await menus.open(selectedRow);
  await menus.choose("[data-menu-restore=before]");
  await has("[data-git-restore-state=unstaged]");
  assert.equal(await js("!!document.querySelector('[data-git-restore-confirm]')"), false);
  await click("[data-git-restore-cancel]");
  await click('[data-comparison] [data-chunk="1"]');
  await has("[data-git-restore-confirm]:enabled");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))");
  await has("[data-git-restore-before]");
  await checkLayout("git");
  assert.equal(readFileSync(start, "utf8"), latest);
  await click('[data-comparison] [data-chunk="1"]');
  await has("[data-git-restore-confirm]:enabled");
  await has('[data-comparison] [data-chunk="1"][aria-current=true]');
  assert.match(await js(find("[data-git-restore-state=ready]") + ".textContent"), /2/);
  await click("[data-previous-change]");
  await has("[data-git-restore-before]");
  assert.equal(await js("!!document.querySelector('[data-git-restore-confirm]')"), false);
  assert.equal(readFileSync(start, "utf8"), latest);
  await click('[data-comparison] [data-chunk="1"]');
  await has("[data-git-restore-confirm]:enabled");
  await shot("git-restore-chunk");
  await click("[data-git-restore-confirm]:enabled");
  await has("[data-git-restore-state=restored]");
  const partial = latest.replace("周四", "周五");
  assert.equal(readFileSync(start, "utf8"), partial);
  assert.equal(git("show", "HEAD:" + file), staged);
  assert.equal(git("show", ":" + file), staged);
  await click("[data-git-show-working]");
  await has("[data-git-stage=working]:enabled");
  assert.equal(await text("after"), partial);
  assert.equal(await js("!!document.querySelector('[data-git-restore], [data-chunk]')"), false);
  await click("[data-git-stage=working]:enabled");
  await has("[data-git-stage=staged]:enabled");
  await click("[data-git-commit='" + second + "']:enabled");
  await click("[data-git-restore-before]");
  await has("[data-git-restore-confirm]:enabled");
  await shot("git-restore-file");
  await click("[data-git-restore-confirm]:enabled");
  await has("[data-git-restore-state=restored]");
  assert.equal(readFileSync(start, "utf8"), before);
  assert.equal(git("show", ":" + file), partial);
  assert.equal(git("rev-parse", "HEAD").trim(), second);
  await click("[data-git-restore-cancel]");
  await click("[data-git-restore-before]");
  await has("[data-git-restore-state=same]");
  await click("[data-git-restore-cancel]");
  await checkLayout("git");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await checkLayout("files");
  await wait(() => js("document.activeElement?.matches('[data-files-toggle]')"), "restore keyboard focus");
  await wait(
    () =>
      js(
        "document.querySelector('[data-active-note] .cm-content').cmTile.root.view.state.doc.toString() === " +
          JSON.stringify(before)
      ),
    "editor updated by restore"
  );
  await click("[data-collaboration-toggle]");
  await checkLayout("history");
  assert.equal(await js("document.querySelectorAll('[data-history-task]').length"), 0);
  await click("[data-git-toggle]");
  await has("[data-git-commit='" + second + "'][aria-current=true]");
  await has("[data-git-refresh]:enabled");
  await js(`(() => {
    const input=document.querySelector("[data-titlebar] input");
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"写作计划");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  })()`);
  await click("[data-result-id='" + file + "']");
  await checkLayout("files");
  assert.equal(git("rev-list", "--count", "HEAD").trim(), "2");

  // At the minimum window size, shrink the left column to its five-button minimum (120 px) and exercise real
  // outside-click handlers, not just programmatic clicks on the mode buttons.
  await js(`document.querySelector('[data-slot=resizable-handle]').dispatchEvent(
    new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}))`);
  await wait(() => js("document.querySelector('#workspace-folders').clientWidth <= 121"), "resized left panel");
  await rememberLayout();
  await checkLayout("files");
  const mouseClick = async (selector) => {
    await has(selector);
    await js(
      `(el=>{el.dispatchEvent(new MouseEvent('mousedown',{button:0,bubbles:true}));el.click()})` +
        "(" +
        find(selector) +
        ")"
    );
  };
  await wait(() => js("document.querySelectorAll('[data-note-item]').length===2"), "new file indexed");
  await js(`(()=>{
    const editor=document.querySelector("[data-active-note] .cm-content").cmTile.root.view;
    editor.dispatch({selection:{anchor:3,head:6}});
    const other=[...document.querySelectorAll("[data-note-item] button")].find(el=>el.textContent.includes("摘录"));
    other.dispatchEvent(new MouseEvent('click',{ctrlKey:true,bubbles:true}));
  })()`);
  const countSelected = () => js("document.querySelectorAll('[data-note-item] .bg-selection.opacity-100').length");
  assert.equal(await countSelected(), 2);
  await mouseClick("[data-git-toggle]");
  await has("[data-git-refresh]:enabled");
  await checkLayout("git");
  await mouseClick("[data-git-working]");
  assert.equal(await js(find("[data-git-branch]") + ".textContent"), git("branch", "--show-current").trim());
  assert.equal(await js("((el)=>el.scrollWidth<=el.clientWidth)(" + find("[data-git-branch]") + ")"), true);
  await shot("git-narrow");
  await mouseClick("[data-collaboration-toggle]");
  await checkLayout("history");
  await mouseClick("[data-new-task]");
  await has("[data-collaboration-panel]");
  await js(
    `document.querySelector('[data-collaboration-panel]').dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`
  );
  await wait(() => js("!document.querySelector('[data-collaboration-panel]')"), "dismiss task dialog");
  await checkLayout("history");
  await mouseClick("[data-files-toggle]");
  await checkLayout("files");
  await has("[data-note-item]");
  assert.equal(await countSelected(), 2);
  assert.deepEqual(
    await js(
      `(()=>{const r=document.querySelector("[data-active-note] .cm-content").cmTile.root.view.state.selection.main; return [r.from,r.to]})()`
    ),
    [3, 6]
  );
  // Keep the distinguishing filename visible even for deeply nested files.
  const nested = [
    "2026 年归档",
    "已完成的工作",
    "走访纪要、校对和后续事项".repeat(3),
    "准备交付的原稿",
    "第一组访谈",
    "终稿.md"
  ];
  mkdirSync(path.join(workspace, ...nested.slice(0, -1)), { recursive: true });
  writeFileSync(path.join(workspace, ...nested), "# 走访纪要");
  await click("[data-git-toggle]");
  await click("[data-git-working]:enabled");
  await click("[data-git-file='" + nested.join("/") + "']:enabled");
  await has("[data-git-detail='" + nested.join("/") + "']");
  await click("[data-path-toggle]");
  await has("[data-path-toggle][aria-expanded=true]");
  const pathLabel = find("[data-change-path]");
  assert.equal(await js(pathLabel + ".textContent"), nested.join("/"));
  assert.ok(await js(pathLabel + ".scrollWidth <= " + pathLabel + ".clientWidth + 1"));
  await shot("git-path");
  await click("[data-path-toggle]");
  await has("[data-path-toggle][aria-expanded=false]");
  // The narrowest English sidebar must fit a three-digit count and a collapsed draft.
  for (let i = 1; i <= 320; i++) writeFileSync(path.join(workspace, "素材", i + ".txt"), "Note " + i);
  await js('localStorage.setItem("language-storage", JSON.stringify({state:{language:"en"}, version:0}))');
  const ready = once(web, "did-finish-load");
  web.reload();
  await ready;
  await click("[data-git-toggle]:enabled");
  await has("[data-git-working]:enabled");
  const resizeColumn = async (index, from, to) => {
    const handle = `document.querySelector('[data-workspace-mode] [data-slot=resizable-panel-group]')
      .querySelectorAll(':scope > [data-slot=resizable-handle]')[${index}]`;
    const atSize = (percent) =>
      js(`((h) => {
        const panel = h.previousElementSibling;
        return !panel.style.transition && Math.abs(Number(h.getAttribute('aria-valuenow'))-${percent})<0.05 &&
          Math.abs(panel.clientWidth - innerWidth * ${percent} / 100) <= 1;
      })(${handle})`);
    await wait(() => atSize(from), "ready to resize column " + index);
    await js(`${handle}.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true,cancelable:true}))`);
    await wait(() => atSize(to), "resized column " + index);
  };
  await resizeColumn(0, 15, 12);
  assert.ok(await js("document.querySelector('#workspace-folders').clientWidth <= 121"));
  await writeMessage("Check the final draft");
  await click("[data-git-composer-toggle]");
  await has("[data-git-draft]");
  assert.ok(Number(await js(find("[data-git-working]") + ".lastElementChild.textContent")) >= 320);
  const selectedInView = () =>
    js(`(() => {
    const row = ${find(selectedRow)}?.getBoundingClientRect();
    const list = ${find("[data-git-list]")}.getBoundingClientRect();
    return row && row.top >= list.top + 27 && row.bottom <= list.bottom + 1;
  })()`);
  await press(selectedRow, "End");
  await wait(selectedInView, "last change in view");
  assert.ok(await js("document.querySelectorAll('[data-git-file]').length < 80"));
  assert.ok(await js(find("[data-git-list]") + ".scrollTop > 1000"));
  const lastFile = await js(find(selectedRow) + ".dataset.gitFile");
  await menus.open(selectedRow);
  assert.ok(
    await js(`(()=>{
    const menu=document.querySelector('[role=menu]');
    const rect=menu.getBoundingClientRect();
    return menu.innerText.includes('Copy Relative Path') && rect.left>=0 && rect.top>=0 &&
        rect.right<=innerWidth && rect.bottom<=innerHeight && menu.scrollWidth<=menu.clientWidth+1;
  })()`)
  );
  await menus.dismiss();
  await wait(selectedInView, "retained last change after dismissing menu");
  await press(selectedRow, "ArrowUp");
  await wait(() => js(find(selectedRow) + ".dataset.gitFile !== " + JSON.stringify(lastFile)), "previous change");
  await press(selectedRow, "ArrowDown");
  await wait(selectedInView, "last change again");
  await click("[data-files-toggle]");
  await has("[data-workspace-mode=files]");
  await click("[data-git-toggle]");
  await has(selectedRow + ":enabled");
  await wait(selectedInView, "retained change visible after returning");
  assert.equal(await js(find(selectedRow) + ".dataset.gitFile"), lastFile);
  await press(selectedRow, "Home");
  await wait(() => js(find("[data-git-list]") + ".scrollTop < 2"), "return to first change");
  const labelsFit = (selector) =>
    js(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.checkVisibility()).every(e=>e.scrollWidth<=e.clientWidth+1)`
    );
  assert.ok(
    await labelsFit("[data-git-working] span, [data-git-composer-toggle] span, [data-git-history-toggle] span")
  );
  await shot("git-narrow-en");
  assert.equal(await js(find("[data-git-sync]") + ".textContent"), "1 unpushed");
  await js('window.api.theme.set("dark")');
  // Narrowing the left panel moved the middle one to 28%. Each key moves it up to 5%.
  await resizeColumn(1, 28, 23);
  await resizeColumn(1, 23, 20);
  await wait(() => js("document.querySelector('[data-git-list]').clientWidth <= 201"), "narrow changes column");
  // Push externally after paging through history. HEAD stays put, but both pages
  // and the selected commit's status must update without losing the draft.
  for (let i = 0; i < 40; i++) git("commit", "--allow-empty", "--only", "-qm", "Review " + i);
  await has("[data-git-commit='" + git("rev-parse", "HEAD").trim() + "']");
  await click("[data-git-more]:enabled");
  await has("[data-git-commit='" + second + "']:enabled");
  await js(find("[data-git-commit='" + second + "']") + ".scrollIntoView({block:'nearest'})");
  await click("[data-git-commit='" + second + "']:enabled");
  await has("[data-git-push-label]");
  assert.equal(await js(find("[data-git-push-label]") + ".textContent"), "Not pushed");
  assert.equal(await js("document.querySelectorAll('[data-git-push=pending]').length"), 41);
  assert.equal(await js(find("[data-git-sync]") + ".textContent"), "41 unpushed");
  assert.ok(await labelsFit("[data-git-sync], [data-git-push], [data-git-branch]"));
  await shot("git-pending-en");
  const scroll = await js(find("[data-git-history]") + ".scrollTop");
  assert.ok(scroll > 0);
  await js(find("[data-git-commit][aria-current=true]") + ".focus({preventScroll:true})");
  git("push", "-q", "origin", "HEAD");
  await has("[data-git-commit='" + second + "'][aria-current=true] [data-git-push=pushed]");
  assert.equal(await js(find("[data-git-history]") + ".scrollTop"), scroll);
  assert.ok(await js("document.activeElement === " + find("[data-git-commit][aria-current=true]")));
  assert.equal(await js(find("[data-git-push-label]") + ".textContent"), "Pushed");
  assert.equal(await js("document.querySelectorAll('[data-git-push=pushed]').length"), 42);
  assert.equal(await js(find("[data-git-sync]") + ".textContent"), "Synced");
  assert.equal(await js(find("[data-git-message]") + ".value"), "Check the final draft");
  await shot("git-synced");
  const indexBeforePush = git("write-tree");
  git("commit", "--allow-empty", "--only", "-qm", "Ready");
  const newest = git("rev-parse", "HEAD").trim();
  await has("[data-git-commit='" + newest + "'] [data-git-push=pending]");
  await openPush();
  await has("[data-git-push-confirm]:enabled");
  assert.ok(await js(find("[data-git-push-panel]") + ".textContent.includes('Push 1 commit')"));
  await shot("git-push-en");
  // Hold the receive hook until the UI checks finish, then reject the first push.
  const hook = path.join(remote, "hooks", "pre-receive");
  writeFileSync(
    hook,
    `#!/bin/sh
i=0
while [ ! -f release ] && [ "$i" -lt 80 ]; do
  sleep 0.1
  i=$((i+1))
done
exit 1
`,
    { mode: 0o755 }
  );
  await click("[data-git-push-confirm]:enabled");
  await has("[data-git-push-trigger]:disabled");
  await has("[data-git-save]:disabled");
  await has("[data-git-message]:enabled");
  await click("[data-git-commit='" + newest + "']:enabled");
  await has("[data-git-commit='" + newest + "'][aria-current=true]");
  await click("[data-git-working]:enabled");
  await has("[data-git-file]:enabled");
  await has("[data-git-stage]:disabled");
  writeFileSync(path.join(remote, "release"), "");
  await wait(
    () =>
      js(`[...document.querySelectorAll("[data-sonner-toast]")].some(el => el.textContent.includes("Push rejected"))`),
    "remote rejection"
  );
  assert.ok(!git("ls-remote", "--heads", "origin").includes(newest));
  await has("[data-git-commit='" + newest + "'] [data-git-push=pending]");
  rmSync(hook);
  await openPush();
  await click("[data-git-push-confirm]:enabled");
  await has("[data-git-commit='" + newest + "'] [data-git-push=pushed]");
  assert.equal(git("rev-parse", "@{upstream}").trim(), newest);
  assert.ok(git("ls-remote", "--heads", "origin").includes(newest));
  assert.equal(git("write-tree"), indexBeforePush);
  assert.equal(await js(find("[data-git-message]") + ".value"), "Check the final draft");
  const beforeFilter = await js(
    'localStorage.getItem("file-filter:" + ' + JSON.stringify(workspace.replaceAll("\\", "/")) + ")"
  );
  const otherPath = '[data-git-file$=".txt"]';
  await has(otherPath);
  const name = await js(find(otherPath) + ".dataset.gitFile.split('/').pop()");
  await menus.open(otherPath);
  await menus.choose("[data-menu-open-file]");
  await has("[data-workspace-mode=files]");
  await wait(
    () => js(find("[data-file-name]") + "?.textContent===" + JSON.stringify(name)),
    "Open clicked worktree file"
  );
  await has("[data-note-item] [data-temporary-file][aria-current=true]");
  assert.equal(
    await js('localStorage.getItem("file-filter:" + ' + JSON.stringify(workspace.replaceAll("\\", "/")) + ")"),
    beforeFilter
  );
  await has("[data-file-filter-trigger][data-filtered]");
  console.log("Revealed a hidden working file without changing the active filters.");
  await click("[data-collaboration-toggle]");
  await has("[data-new-task]");
  assert.ok(await labelsFit("#workspace-folders h2, [data-chat-tab] span"));
  console.log(
    "Passed shared panels, retained drafts, global search, keyboard focus, Git entry, init, private archive exclusion, stage, unstage, commit, publish, push, push status across log pages, working/index/history comparisons, protected file and hunk restores, and isolated collaboration."
  );
}
function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Git smoke timed out")), 48000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_e, win) => {
  win.setFocusable(false);
  win.setOpacity(0);
  win.webContents.once("did-finish-load", () => test(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
