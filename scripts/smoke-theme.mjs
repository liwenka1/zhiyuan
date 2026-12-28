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
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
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
  const enter = async (value, kind = "accent") => {
    await evaluate(`(el => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event("input",{bubbles:true}));
    })(${element("[data-color-hex=" + kind + "]")})`);
  };
  // Inspect the closing state, while the popup can still be visible. Hidden windows may suspend animation frames.
  const closePicker = async (kind, action) => {
    const input = element("[data-color-hex=" + kind + "]");
    const read = () =>
      evaluate(`(input => {
      if (!input) return null;
      const hint = document.getElementById(input.getAttribute("aria-describedby"));
      return {
        closed: input.closest("[data-slot=popover-content]").hasAttribute("data-closed"),
        fields: [input.value, input.getAttribute("aria-invalid"), hint.textContent]
      };
    })(${input})`);
    await wait(async () => (await read())?.closed === false, kind + " picker open");
    const before = await read();
    await click("[data-color-" + action + "=" + kind + "]");
    await wait(async () => {
      const current = await read();
      if (!current) return true;
      assert.deepEqual(current.fields, before.fields, kind + " picker changed during " + action);
      return current.closed;
    }, kind + " picker closing");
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
  await checkColorHelp(web, evaluate);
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
    evaluate(`Array.from(document.querySelectorAll("[data-accent-preset], [data-color-custom=accent]"), el => {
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
  const background = token("background");
  const panelColors = () =>
    evaluate(`[
    getComputedStyle(document.querySelector("#workspace-folders").parentElement).backgroundColor,
    getComputedStyle(document.querySelector("aside:not(#workspace-folders)").parentElement).backgroundColor,
    getComputedStyle(document.querySelector("main").parentElement).backgroundColor
  ]`);
  const editorInk = () => evaluate(`getComputedStyle(document.querySelector(".cm-content")).color`);
  const savedInk = await editorInk();
  const neutral = await panelColors();
  assert.equal(new Set(neutral).size, 1);
  const changeSurface = async (name) => {
    await click("[data-surface-preset=" + name + "]");
    await wait(
      () => evaluate("!!" + element("[data-surface-preset=" + name + "][aria-pressed=true]")),
      name + " surface"
    );
    const tint = await evaluate(background);
    await wait(async () => (await other.webContents.executeJavaScript(background)) === tint, "surface in other window");
    assert.equal(win.getBackgroundColor().toUpperCase(), tint);
    assert.equal(other.getBackgroundColor().toUpperCase(), tint);
  };
  const surfaces = new Set();
  const presets = await evaluate(
    "Array.from(document.querySelectorAll('[data-surface-preset]'), el => el.dataset.surfacePreset)"
  );
  assert.deepEqual(presets, ["neutral", "warm", "mist", "sage", "lilac", "rose"]);
  for (const name of [...presets.slice(1), "neutral"]) {
    await changeSurface(name);
    const panels = await panelColors();
    assert.equal(new Set(panels).size, name === "neutral" ? 1 : 3);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.cm-editor')).backgroundColor"), panels[2]);
    assert.equal(await editorInk(), savedInk);
    assert.equal(await evaluate(token("editor-title")), contentColor);
    assert.equal((await saved()).accent.preset, "teal");
    surfaces.add(panels[1]);
  }
  assert.equal(surfaces.size, presets.length);
  assert.deepEqual(await panelColors(), neutral);

  await click("[data-color-custom=accent]");
  await wait(() => evaluate("!!" + element("[data-color-hex=accent]")), "color input");
  await enter("12345");
  assert(await evaluate(element("[data-color-apply=accent]") + ".disabled"));
  assert.equal(await evaluate(element("[data-color-hex=accent]") + ".getAttribute('aria-invalid')"), "true");
  await enter("#FFF");
  await wait(async () => (await evaluate(primary)) !== teal, "local preview");
  assert.notEqual(await evaluate(primary), "#FFFFFF");
  assert.equal(await remote(), teal);
  assert.equal((await saved()).accent.preset, "teal");
  await closePicker("accent", "custom");
  await wait(async () => (await evaluate(primary)) === teal, "cancel preview");
  await click("[data-color-custom=accent]");
  await wait(() => evaluate("!!" + element("[data-color-hex=accent]")), "reopen picker");
  assert.equal(await evaluate(element("[data-color-hex=accent]") + ".value"), (await saved()).accent.custom);
  await enter("#abc");
  await closePicker("accent", "cancel");
  await click("[data-color-custom=accent]");
  await wait(() => evaluate("!!" + element("[data-color-hex=accent]")), "reopen after cancel");
  await enter("#a13569");
  await closePicker("accent", "apply");
  await wait(async () => (await saved()).accent.custom === "#A13569", "save custom");
  await wait(async () => (await remote()) === (await evaluate(primary)), "other window accent update");
  const openSurface = async () => {
    await click("[data-color-custom=surface]");
    await wait(() => evaluate("!!" + element("[data-color-hex=surface]")), "surface input");
  };
  await openSurface();
  await enter("fde", "surface");
  await wait(async () => (await evaluate(background)) !== "#FFFFFF", "local surface preview");
  const preview = await panelColors();
  const apply = element("[data-color-apply=surface]");
  const top = apply + ".offsetTop";
  const offset = await evaluate(top);
  await enter("fdeb", "surface");
  assert.ok(await evaluate(apply + ".disabled"));
  assert.equal(await evaluate(top), offset);
  assert.deepEqual(await panelColors(), preview);
  assert.equal((await saved()).surface.preset, "neutral");
  assert.equal(await other.webContents.executeJavaScript(background), "#FFFFFF");
  await closePicker("surface", "cancel");
  await wait(async () => (await evaluate(background)) === "#FFFFFF", "surface cancel");
  await openSurface();
  await enter("#aaa", "surface");
  await closePicker("surface", "cancel");
  await openSurface();
  await enter("e7f2ef", "surface");
  await closePicker("surface", "apply");
  const customSurface = { preset: "custom", custom: "#E7F2EF" };
  await wait(async () => (await saved()).surface.custom === customSurface.custom, "surface applied");
  const lightPanels = await panelColors();
  const lightTint = await evaluate(background);
  assert.notDeepEqual(lightPanels, neutral);
  assert.equal(lightTint, win.getBackgroundColor().toUpperCase());
  const custom = await evaluate(primary);
  assert.equal((await saved()).accent.custom, "#A13569");
  assert.equal(await editorInk(), savedInk);
  await wait(async () => (await other.webContents.executeJavaScript(background)) === lightTint, "surface synced");

  assert.deepEqual(await positions(), swatches, "Selecting custom must not shift preset buttons");
  await mode("dark");
  await wait(async () => (await remote()) !== custom, "other window dark mode");
  assert.equal((await saved()).accent.custom, "#A13569");
  assert.deepEqual((await saved()).surface, customSurface);
  assert.notDeepEqual(await panelColors(), lightPanels);
  const dark = await evaluate(primary);
  assert.equal(await remote(), dark);
  const darkPanels = await panelColors();
  await preset("blue");
  assert.deepEqual(await panelColors(), darkPanels);
  assert.equal((await saved()).accent.custom, "#A13569");
  await click("[data-color-custom=accent]");
  await click("[data-color-apply=accent]");
  await wait(async () => (await evaluate(primary)) === dark, "reuse custom");
  await mode("light");
  await wait(async () => (await evaluate(primary)) === custom, "return to light");
  assert.deepEqual(await panelColors(), lightPanels);
  await changeSurface("warm");
  assert.equal((await saved()).surface.custom, customSurface.custom);
  await openSurface();
  await click("[data-color-apply=surface]");
  await wait(async () => (await saved()).surface.preset === "custom", "reuse custom surface");
  const reload = once(web, "did-finish-load");
  web.reload();
  await reload;
  await wait(
    async () => (await evaluate(primary)) === custom && (await evaluate(background)) === lightTint,
    "restored appearance"
  );
  // Reload restores the workspace without selecting a file. Reopen a note to inspect the editor.
  await click("[data-note-item] button");
  await wait(() => evaluate("!!" + element(".cm-content")), "reopened editor");
  assert.equal(await editorInk(), savedInk);
  assert.deepEqual(await panelColors(), lightPanels);
  await click("[data-settings-toggle]");
  await click("[data-color-custom=accent]");
  await closePicker("accent", "reset");
  await wait(async () => (await saved()).accent.preset === "blue", "default blue");
  assert.deepEqual((await saved()).surface, customSurface);
  await openSurface();
  await closePicker("surface", "reset");
  await wait(
    async () => (await saved()).surface.preset === "neutral" && (await evaluate(primary)) === original,
    "reset surface"
  );
  assert.deepEqual(await panelColors(), neutral);
  assert.equal((await evaluate('window.api.theme.setSurface({preset:"custom",custom:"invalid"})')).ok, false);
  assert.equal((await saved()).surface.preset, "neutral");
  await mode("system");
  assert.equal((await saved()).themeMode, "system");
  const invalid = await evaluate('window.api.theme.setAccent({preset:"custom",custom:"var(--background)"})');
  assert.equal(invalid.ok, false);
  assert.equal((await saved()).accent.preset, "blue");
  console.log("Desktop theme smoke passed");
}

async function checkColorHelp(web, evaluate) {
  const tooltip = "document.querySelector('[role=tooltip]')";
  const pressEscape = async () => {
    for (const type of ["keyDown", "keyUp"]) {
      await web.debugger.sendCommand("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27
      });
    }
    await wait(() => evaluate("!" + tooltip), "dismiss color help");
    assert.ok(await evaluate("!!document.querySelector('[data-settings-page]')"));
  };
  const move = async (selector) => {
    const point = await evaluate(`(() => {
      const r = document.querySelector('${selector}').getBoundingClientRect();
      return { x: r.left + r.width/2, y: r.top + r.height/2 };
    })()`);
    await web.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  };
  assert.deepEqual(
    await evaluate("Array.from(document.querySelectorAll('[data-color-help]'), el => el.dataset.colorHelp)"),
    ["accent", "surface"]
  );
  assert.equal(await evaluate("!!" + tooltip), false);
  web.debugger.attach();
  try {
    await web.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await move("[data-theme-mode=light]");
    for (const kind of ["accent", "surface"]) {
      const selector = "[data-color-help=" + kind + "]";
      const trigger = "document.querySelector('" + selector + "')";
      const visible = () =>
        evaluate(`${tooltip}?.id === ${trigger}.getAttribute('aria-describedby') && !!${tooltip}?.textContent`);
      await move(selector);
      await wait(visible, kind + " help on hover");
      await pressEscape();
      await move("[data-theme-mode=light]");
      await evaluate(trigger + ".focus()");
      await wait(visible, kind + " help on focus");
      await pressEscape();
      await evaluate(trigger + ".blur()");
    }
    await move("[data-surface-preset=mist]");
    await delay(400);
    assert.equal(await evaluate("!!" + tooltip), false, "Preset buttons have no hover hint");
  } finally {
    web.debugger.detach();
  }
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
