// Use an isolated profile, project and interactive shell. Never send input to an existing session.
import { itemMenus } from "./menu-fixture.mjs";
import { app } from "electron";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-terminal-")));
process.env.CODEX_HOME = path.join(root, ".codex");
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, ZDOTDIR: root });
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
if (process.platform !== "win32") process.env.SHELL = "/bin/sh";
const workspace = path.join(root, "项目 A");
mkdirSync(workspace);
const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();
const remote = path.join(root, "remote.git");
git("init", "-q");
git("config", "user.name", "Tester");
git("config", "user.email", "test@example.invalid");
git("config", "commit.gpgsign", "false");
git("init", "--bare", "-q", remote);
git("remote", "add", "origin", remote);
git("commit", "--allow-empty", "-qm", "Initial");
const note = path.join(workspace, "项目笔记.md");
writeFileSync(note, "# 项目笔记\n\n这个工作区只用于验证终端。\n");
process.argv = [process.execPath, fileURLToPath(import.meta.url), note];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

async function test(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  web.setBackgroundThrottling(false);
  win.setSize(1000, 600);
  web.debugger.attach("1.3");
  const send = (name, params) => web.debugger.sendCommand(name, params);
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const js = (source) => web.executeJavaScript(source);
  const shot = async (name) => {
    if (!process.env.ZHIYUAN_SHOTS) return;
    await delay(200);
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
  };
  const q = (selector) => "document.querySelector(" + JSON.stringify(selector) + ")";
  const wait = async (expr) => {
    for (let i = 0; i < 160; i++) {
      if (await js("Boolean(" + expr + ")")) return;
      await delay(35);
    }
    throw new Error(
      "Timed out waiting for " +
        expr +
        " " +
        (await js(
          "JSON.stringify([document.activeElement?.tagName, document.querySelector('[data-terminal-toggle]')?.ariaPressed,document.querySelector('#workspace-terminal')?.clientHeight])"
        ))
    );
  };
  const click = async (selector) => {
    await wait(q(selector));
    await js(q(selector) + ".click()");
  };
  const press = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    for (const type of ["rawKeyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
  };
  const toggle = () => press("\x60", "Backquote", 192, 2);
  const term = q("#workspace-terminal");
  const focused = "document.activeElement?.matches('.is-active .xterm-helper-textarea')";
  const visible = async () => {
    await wait(term + "?.clientHeight >= 140 && " + q("[data-terminal-toggle][aria-pressed=true]"));
    await wait(focused);
    assert.ok(await js(q("main") + ".getBoundingClientRect().bottom <= " + term + ".getBoundingClientRect().top"));
  };
  const closed = () =>
    wait(term + "?.clientHeight === 0 && " + q("[data-terminal-toggle][aria-pressed=false]") + " && !" + focused);
  const run = async (line) => {
    assert.ok(await js(focused));
    await js(
      "(()=>{const data=new DataTransfer();data.setData('text/plain'," +
        JSON.stringify(line) +
        ");document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()"
    );
    await press("Enter", "Enter", 13);
  };
  const editor = q("[data-active-note] .cm-content");
  await wait(editor);
  await js(
    "window.rendererErrors=[];window.addEventListener('error', e => window.rendererErrors.push(e.message));void 0"
  );
  await closed();
  assert.equal(await js(q(".terminal-panel")), null);
  await js(
    "window.ptyOutput='';window.ptyIds=new Set();window.api.terminal.onData(({id,data})=>{window.ptyIds.add(id);window.ptyOutput+=data});void 0"
  );
  await js(editor + ".focus()");
  await toggle();
  await visible();
  await wait("window.ptyIds.size===1");
  const windows = process.platform === "win32";
  await run(windows ? "set DOCK_TEST=shared" : "DOCK_TEST=shared");
  await run(windows ? "echo dir=%CD%" : "printf 'dir=%s\\n' \"$PWD\"");
  await wait("window.ptyOutput.includes(" + JSON.stringify("dir=" + workspace) + ")");
  await js("window.firstShell=document.activeElement");
  assert.equal(await js(q("[data-terminal-name]") + ".tabIndex"), 0);
  await menus.open("[data-terminal-name]", true);
  await menus.dismiss();
  await menus.open("[data-terminal-name]");
  assert.ok(await js("!!" + q("[data-terminal-rename]") + " && !" + q("[data-terminal-close]")));
  await menus.dismiss();
  await js("window.firstShell.focus()");
  const initialHeight = await js(term + ".clientHeight");
  const drag = async (dy) => {
    const { x, y } = await js(
      "(()=>{ const r=document.querySelector('#workspace-detail').nextElementSibling.getBoundingClientRect(); return {x:Math.round(r.left+r.width/2),y:Math.floor(r.top)} })()"
    );
    const move = (type, y, buttons) =>
      send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
    await move("mouseMoved", y, 0);
    await move("mousePressed", y, 1);
    for (let i = 1; i <= 7; i++) {
      await move("mouseMoved", y + Math.round((i * dy) / 7), 1);
      await delay(20);
    }
    await move("mouseReleased", y + dy, 0);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 80, y: 25 });
  };
  await drag(56);
  await wait(term + ".clientHeight<" + (initialHeight - 30));
  const resizedHeight = await js(term + ".clientHeight");
  await js("window.firstShell.focus()");
  if (!windows) await run("sleep 0.6; printf 'done=%s\\n' \"$DOCK_TEST\"");
  await toggle();
  await closed();
  assert.ok(await js("document.activeElement===" + editor));
  if (!windows) await wait("window.ptyOutput.includes('done=shared')");
  assert.ok(await js(term + ".querySelector('.terminal-panel').closest('[inert]') !== null"));
  await click("[data-git-toggle]");
  const draft = q("[data-git-message]");
  await wait(draft + "?.checkVisibility()");
  await js(draft + ".focus()");
  await send("Input.insertText", { text: "未提交的草稿" });
  await toggle();
  await visible();
  assert.ok(await js("document.activeElement===window.firstShell"));
  assert.ok(Math.abs((await js(term + ".clientHeight")) - resizedHeight) <= 2);
  // Push through the real shell without changing views, returning focus or clicking Refresh.
  await wait(q("[data-git-sync=untracked]"));
  await run("git push -qu origin HEAD");
  await wait(q("[data-git-push=pushed]"));
  await run("git commit -qm Next --allow-empty");
  await wait(q("[data-git-push=pending]"));
  const head = git("rev-parse", "HEAD");
  await run("git -c protocol.file.allow=never push -q || echo PUSH_FAILED");
  await wait("window.ptyOutput.includes('\\nPUSH_FAILED\\r')");
  await delay(450);
  assert.notEqual(git("rev-parse", "@{upstream}"), head);
  assert.ok(await js(q("[data-git-commit='" + head + "'] [data-git-push=pending]") + " !== null"));
  const started = Date.now();
  await run("git push -q");
  await wait(q("[data-git-commit='" + head + "'] [data-git-push=pushed]"));
  console.log("Local push and automatic status update took", Date.now() - started, "ms");
  assert.equal(git("rev-parse", "@{upstream}"), head);
  assert.ok(await js("document.activeElement===window.firstShell"));
  assert.equal(await js(draft + ".value"), "未提交的草稿");
  await press("Escape", "Escape", 27);
  await wait(q("[data-workspace-mode=git]"));
  await toggle();
  await closed();
  assert.ok(await js("document.activeElement===" + draft + " && " + draft + ".value==='未提交的草稿'"));
  await click("[data-terminal-toggle]");
  await visible();
  await click("[data-collaboration-toggle]");
  await wait(q("[data-workspace-mode=history]"));
  assert.ok(await js(term + ".clientHeight>=140 && window.firstShell.isConnected"));
  await click("[data-terminal-toggle]");
  await closed();
  await toggle();
  await visible();
  await press("Escape", "Escape", 27);
  await wait(q("[data-workspace-mode=history]"));
  await click("[data-settings-toggle]");
  await wait(q("[data-settings-page]") + "?.contains(document.activeElement)");
  assert.ok(await js(term + ".clientHeight>=140"));
  await toggle();
  await closed();
  await js("window.settingsFocus=document.activeElement");
  await toggle();
  await visible();
  await press("Escape", "Escape", 27);
  await wait(q("[data-settings-page]"));
  assert.ok(await js("document.activeElement===window.firstShell && window.ptyIds.size===1"));
  await press("c", "KeyC", 67, 2);
  await run(windows ? "echo check=%DOCK_TEST%" : "printf 'check=%s\\n' \"$DOCK_TEST\"");
  await wait("window.ptyOutput.includes('check=shared')");
  await click("[data-terminal-new]");
  await wait("window.ptyIds.size===2 && document.activeElement!==window.firstShell && " + focused);
  if (!windows) {
    if (process.env.ZHIYUAN_SHOTS) {
      await run("PS1='project $ '; printf '\\033[2J\\033[H'");
      await wait("window.ptyOutput.includes('\\x1b[2J\\x1b[H')");
    }
    await run("git -c core.quotepath=false status --porcelain");
    await wait("window.ptyOutput.includes('?? ')");
    await shot("settings");
  }
  await click(".terminal-panel__list-item");
  await wait("document.activeElement===window.firstShell");
  await click("[data-terminal-hide]");
  await closed();
  assert.ok(await js("document.activeElement===window.settingsFocus"));
  await click("[data-settings-page] [role=tab]:nth-child(3)");
  const editShortcut = "[data-settings-page] [data-slot=item-actions] button[aria-label]";
  await click(editShortcut);
  await wait(q("[role=dialog]") + "?.contains(document.activeElement)");
  await toggle();
  await closed();
  assert.ok(await js(q("[role=dialog]") + ".contains(document.activeElement)"));
  await press("Escape", "Escape", 27);
  await wait("!" + q("[role=dialog]"));
  await click("[data-files-toggle]");
  await wait(q("[data-workspace-mode=files]") + " && !" + q("[data-settings-page]"));
  await toggle();
  await visible();
  assert.ok(await js("document.activeElement===window.firstShell && window.ptyIds.size===2"));
  await click("[data-git-toggle]");
  await wait(draft + "?.checkVisibility()");
  assert.ok(await js(draft + ".value==='未提交的草稿'"));
  await click("[data-terminal-tab]:last-child .terminal-panel__list-item");
  await wait(focused + " && document.activeElement!==window.firstShell");
  await shot("git");
  assert.equal(await js("document.querySelectorAll('#workspace-terminal button button').length"), 0);
  const second = "[data-terminal-tab]:last-child ";
  await menus.open(second + " .terminal-panel__list-item");
  await menus.choose("[data-terminal-rename]");
  await wait("document.activeElement?.matches('[role=dialog] input')");
  await js("document.activeElement.select()");
  const name = "测试环境运行检查与构建".repeat(4);
  await send("Input.insertText", { text: name });
  await press("Enter", "Enter", 13);
  await wait(q("[data-terminal-name]") + ".textContent === " + JSON.stringify(name));
  await shot("terminal-long-name");
  const overflowing =
    await js(`[...document.querySelectorAll("#workspace-terminal, .terminal-panel__list [data-slot=scroll-area-viewport], [data-terminal-tab]")]
    .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.id || e.dataset.slot || 'tab', e.clientWidth, e.scrollWidth])`);
  assert.deepEqual(overflowing, []);
  await click(".terminal-panel__list-item");
  await wait("document.activeElement===window.firstShell");
  await menus.open(second + " .terminal-panel__list-item");
  assert.ok(await js(q("[data-terminal-name]") + ".textContent !== " + JSON.stringify(name)));
  await menus.choose("[data-terminal-close]");
  await wait("!" + q("[data-terminal-tab]"));
  assert.ok(
    await js(
      "window.firstShell.isConnected && " + q("[data-terminal-name]") + ".textContent !== " + JSON.stringify(name)
    )
  );
  await js("window.firstShell.focus()");
  await drag((await js(term + ".clientHeight")) - 12);
  await closed();
  await click("[data-files-toggle]");
  await click("[data-file-more-trigger]");
  await click("[data-file-more-menu] [role=menuitemcheckbox]:has(.lucide-terminal)");
  await wait("!" + q("[data-file-more-menu]"));
  await visible();
  assert.equal(await js("window.ptyIds.size"), 2);
  await toggle();
  await closed();
  assert.deepEqual(await js("window.rendererErrors"), []);
  web.debugger.detach();
  console.log(
    "Passed real shell, shared tabs, focus, files, history, automatic push status, Git draft, settings and shortcut recorder."
  );
}
function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Terminal smoke timed out")), 40000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_event, win) => {
  win.setFocusable(false);
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.webContents.once("did-finish-load", () => test(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
