// Run the built app with an isolated profile. Exercise the real settings, not just the palette helper.
import { app } from "electron";
import { once } from "node:events";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-theme-")));
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  const directory = path.join(root, key);
  mkdirSync(directory);
  app.setPath(key, directory);
}
const workspace = path.join(root, "workspace");
const start = path.join(workspace, "旅行日记.md");
mkdirSync(path.join(workspace, "工作项目", "纸鸢"), { recursive: true });
writeFileSync(start, "# 旅行日记\n\n六月的风景与沿途记录。");
writeFileSync(path.join(workspace, "工作项目", "纸鸢", "产品方案.md"), "# 产品方案");
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

async function wait(predicate, message) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await predicate()) return;
    await delay(50);
  }
  throw new Error("Timed out waiting for " + message);
}

async function exercise(win) {
  const web = win.webContents;
  win.setIgnoreMouseEvents(true);
  win.setSize(1000, 650);
  win.hide();
  web.setBackgroundThrottling(false);
  const evaluate = (expression) => web.executeJavaScript(expression);
  const element = (selector) => "document.querySelector(" + JSON.stringify(selector) + ")";
  const click = async (selector) => {
    await wait(() => evaluate("!!" + element(selector)), selector);
    await evaluate(element(selector) + ".click()");
  };
  const enter = async (value) => {
    await evaluate(`(el => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event("input",{bubbles:true}));
    })(${element("[data-accent-hex]")})`);
  };
  const styles = "getComputedStyle(document.documentElement)";
  const token = (name) => styles + ".getPropertyValue(" + JSON.stringify("--" + name) + ").trim()";
  const primary = token("primary");
  const saved = () => evaluate("window.api.theme.get().then(result=>result.value)");
  const mode = async (name) => {
    await click("[data-theme-mode=" + name + "]");
    await wait(() => evaluate("!!" + element("[data-theme-mode=" + name + "][aria-pressed=true]")), name + " mode");
  };
  const preset = async (name) => {
    await click("[data-accent-preset=" + name + "]");
    await wait(
      () => evaluate("!!" + element("[data-accent-preset=" + name + "][aria-pressed=true]")),
      name + " preset"
    );
  };
  await wait(() => evaluate("!!" + element(".cm-content")), "initial editor");
  await click("[data-settings-toggle]");
  await mode("light");
  const original = await evaluate(primary);
  const contentColor = await evaluate(token("editor-title"));
  const colors = new Set();
  for (const name of ["blue", "purple", "pink", "orange", "green", "teal"]) {
    await preset(name);
    colors.add(await evaluate(primary));
    assert.equal(await evaluate(token("editor-title")), contentColor);
    assert.equal(await evaluate(token("ring")), await evaluate(primary));
  }
  assert.equal(colors.size, 6);
  const teal = await evaluate(primary);
  const positions = () =>
    evaluate(`Array.from(document.querySelectorAll("[data-accent-preset], [data-accent-custom]"), el => {
    const bounds = el.getBoundingClientRect();
    return [bounds.left, bounds.top + bounds.height / 2];
  })`);
  const swatches = await positions();
  assert.equal(new Set(swatches.map(([, y]) => y)).size, 1, "All accent choices fit in one row");
  const next = once(app, "browser-window-created");
  assert.equal((await evaluate("window.api.window.newWindow()")).ok, true);
  const [, other] = await next;
  other.webContents.setBackgroundThrottling(false);
  other.setIgnoreMouseEvents(true);
  other.hide();
  const remote = () => other.webContents.executeJavaScript(primary);
  await wait(async () => (await remote()) === teal, "new window color");
  await click("[data-accent-custom]");
  await wait(() => evaluate("!!" + element("[data-accent-hex]")), "color input");
  await enter("12345");
  assert(await evaluate(element("[data-accent-apply]") + ".disabled"));
  await enter("#FFF");
  await wait(async () => (await evaluate(primary)) !== teal, "local preview");
  assert.notEqual(await evaluate(primary), "#FFFFFF");
  assert.equal(await remote(), teal);
  assert.equal((await saved()).accent.preset, "teal");
  await click("[data-accent-custom]");
  await wait(async () => (await evaluate(primary)) === teal, "cancel preview");
  await click("[data-accent-custom]");
  await wait(() => evaluate("!!" + element("[data-accent-hex]")), "reopen picker");
  await enter("#a13569");
  await click("[data-accent-apply]");
  await wait(async () => (await saved()).accent.custom === "#A13569", "save custom");
  const custom = await evaluate(primary);
  await wait(async () => (await remote()) === custom, "other window color update");
  assert.deepEqual(await positions(), swatches, "Selecting custom must not shift preset buttons");
  await mode("dark");
  await wait(async () => (await remote()) !== custom, "other window dark mode");
  assert.equal((await saved()).accent.custom, "#A13569");
  const dark = await evaluate(primary);
  assert.equal(await remote(), dark);
  await preset("blue");
  assert.equal((await saved()).accent.custom, "#A13569");
  await click("[data-accent-custom]");
  await click("[data-accent-apply]");
  await wait(async () => (await evaluate(primary)) === dark, "reuse custom");
  await mode("light");
  await wait(async () => (await evaluate(primary)) === custom, "return to light");
  const reload = once(web, "did-finish-load");
  web.reload();
  await reload;
  await wait(async () => (await evaluate(primary)) === custom, "restored appearance");
  await click("[data-settings-toggle]");
  await click("[data-accent-custom]");
  await click("[data-accent-reset]");
  await wait(async () => (await evaluate(primary)) === original, "default blue");
  await mode("system");
  assert.equal((await saved()).themeMode, "system");
  const invalid = await evaluate('window.api.theme.setAccent({preset:"custom",custom:"var(--background)"})');
  assert.equal(invalid.ok, false);
  assert.equal((await saved()).accent.preset, "blue");
  console.log("Desktop theme smoke passed");
}

function fail(error) {
  console.error(error);
  app.exit(1);
}
setTimeout(() => fail(new Error("Theme smoke timed out")), 60000).unref();
app.once("browser-window-created", (_event, win) => {
  win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
