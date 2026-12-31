// Run the built app in an isolated Electron profile. Real Chromium drops exercise the preload grant.
import { app } from "electron";
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zhiyuan-attachments-")));
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
const workspace = path.join(root, "workspace");
const article = path.join(root, "article.md");
const image = path.join(root, "late.png");
const folder = path.join(root, "media");
mkdirSync(path.join(folder, "nested"), { recursive: true });
const markdown = "# Article\n\n![Pending](./late.png)\n";
mkdirSync(workspace);
writeFileSync(path.join(workspace, "start.md"), "# Start\n");
writeFileSync(article, markdown);
copyFileSync(fileURLToPath(new URL("../apps/desktop/resources/icon.png", import.meta.url)), image);

copyFileSync(image, path.join(folder, "nested", "gallery.png"));

for (const key of ["appData", "userData", "sessionData", "logs"]) {
  const directory = path.join(root, key);
  mkdirSync(directory);
  app.setPath(key, directory);
}
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), path.join(workspace, "start.md")];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

async function exercise(window) {
  const web = window.webContents;
  window.setIgnoreMouseEvents(true);
  web.setBackgroundThrottling(false);
  const evaluate = (expression) => web.executeJavaScript(expression);
  const wait = async (description, condition) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (typeof condition === "function" ? condition() : await evaluate("Boolean(" + condition + ")")) return;
      await delay(50);
    }
    throw new Error("Timed out waiting for " + description);
  };

  // The opening sidebar animation can move a row all the way across the editor.
  // Require the intended element to own the same point on consecutive frames.
  const center = async (element) => {
    const deadline = Date.now() + 5000;
    let previous;
    while (Date.now() < deadline) {
      const point = await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
        const item = ${element};
        if (!item) return resolve(null);
        const rect = item.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        resolve(item.contains(document.elementFromPoint(x, y)) ? { x, y } : null);
      }))`);
      if (point && previous && Math.abs(point.x - previous.x) < 1 && Math.abs(point.y - previous.y) < 1) return point;
      previous = point;
    }
    throw new Error("No stable drop target for " + element);
  };
  const drop = async (selector, files) => {
    const coords = await center(`document.querySelector(${JSON.stringify(selector)})`);
    for (const type of ["dragEnter", "dragOver", "drop"]) {
      await web.debugger.sendCommand("Input.dispatchDragEvent", {
        type,
        ...coords,
        data: { files, items: [], dragOperationsMask: 1 }
      });
    }
  };

  const checkToolbar = async (page) => {
    const toolbar =
      '(document.querySelector("[data-settings-page]") ?? document).querySelector("[data-workspace-toolbar]")';
    const layout = await evaluate(`(() => {
      const bar = ${toolbar};
      const rect = bar.getBoundingClientRect();
      const controls = Array.from(bar.querySelectorAll("button"));
      const buttons = controls.map(button => button.getBoundingClientRect());
      return {
        labeled: controls.every(button => button.ariaLabel?.trim()),
        height: rect.height,
        rightInset: Math.round(rect.right - buttons.at(-1).right),
        singleRow: buttons.every((button, index) =>
          button.height === 28 && button.top === rect.top + 10 && button.left >= rect.left &&
          (!index || button.left >= buttons[index - 1].right + 4))
      };
    })()`);
    assert.deepEqual(layout, { labeled: true, height: 48, rightInset: 12, singleRow: true }, page + " toolbar");
    const nativeHints = await evaluate(
      'Array.from(document.querySelectorAll("button[title], button [title], [role=button][title]"), element => element.getAttribute("title"))'
    );
    assert.deepEqual(nativeHints, [], page + " button titles");
    if (page === "Markdown" || page === "image") {
      assert.equal(await evaluate(`${toolbar}.querySelectorAll("button").length`), 5, page + " compact toolbar");
    }
    // All icon-only tools use the same delayed, non-interactive hint. Text tabs do not need one.
    for (const index of page === "image" ? [3, 4] : page === "settings" ? [-1] : [0]) {
      const button = `Array.from(${toolbar}.querySelectorAll("button")).at(${index})`;
      const { x, y } = await center(button);
      await web.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - 5, y });
      await web.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await delay(550);
      assert.equal(await evaluate(`${button}.matches(":hover")`), true, page + " button hovered");
      const hint = 'document.querySelector("[data-action-hint][role=tooltip]")';
      await wait(page + " hover hint", hint + "?.innerText.includes(" + button + ".ariaLabel)");
      assert.equal(await evaluate('document.querySelectorAll("[role=tooltip]").length'), 1, page + " one hover hint");
    }
  };

  const list = "[data-note-item] button";
  const filter = 'document.querySelector("[data-file-filter-trigger]")';
  const chooseType = async (type) => {
    await evaluate(`${filter}.click()`);
    const option = `document.querySelector('[data-file-type="${type}"]')`;
    await wait("file filter options", option);
    await evaluate(`${option}.click()`);
    await wait("checked type", `${option}.ariaChecked === "true"`);
    await evaluate(`${filter}.click()`);
    await wait("filter menu closed", '!document.querySelector("[data-file-filter-menu]")');
  };
  const row = (name) =>
    `Array.from(document.querySelectorAll('${list}')).find(el => el.textContent.includes('${name}'))`;
  const checkFileIcon = async (container, name) => {
    const icon = `${container}?.querySelector('[data-file-icon="${name}"]')`;
    await wait(
      `local ${name} icon`,
      `${icon}?.clientWidth === 16 && ${icon}.clientHeight === 16 && getComputedStyle(${icon}).backgroundImage.includes("data:image/svg+xml")`
    );
  };
  const preview = `document.querySelector('img[alt="Pending"]')`;
  const body = `document.querySelector(".cm-content")?.textContent`;
  await wait("startup editor", `${body}?.includes("# Start") && document.querySelector('${list}')`);
  window.focus();
  web.focus();
  web.debugger.attach();
  try {
    await web.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    // macOS can forward physical pointer movements through a click-through window.
    window.hide();
    await checkToolbar("Markdown");
    const breadcrumbs = 'document.querySelector("[data-file-breadcrumbs]")';
    const more = 'document.querySelector("[data-file-more-trigger]")';
    const views = `document.querySelectorAll('[data-file-more-menu] [role="menuitemcheckbox"]')`;
    const toggleExportPreview = async (checked) => {
      await evaluate(`${more}.click()`);
      await wait("Markdown view actions", `${views}.length === 3`);
      assert.equal(await evaluate(`${views}[0].ariaChecked`), String(checked));
      await evaluate(`${views}[0].click()`);
      await wait("More menu dismissed", '!document.querySelector("[data-file-more-menu]")');
    };
    await toggleExportPreview(false);
    const frame = `document.querySelector('iframe[title="export-preview"]')`;
    await wait("export preview from More", `${frame}?.contentDocument?.body?.textContent.includes("Start")`);
    await toggleExportPreview(true);
    // The last export is cached in a hidden frame. Assert the visible panes instead of unmounting.
    await wait(
      "return to original editor",
      `document.querySelector(".cm-content")?.clientWidth > 0 && !document.querySelector("[data-note-preview]")?.clientWidth && ${body}?.includes("# Start")`
    );
    await checkFileIcon(breadcrumbs, "markdown");
    await checkFileIcon(row("start"), "markdown");
    await drop(list, [article]);
    await wait("imported article row", `!!${row("article")}`);
    assert.equal(await evaluate(`${body}.includes("# Start")`), true);
    await evaluate(`${row("article")}.click()`);
    await wait("Markdown drop", `${body}?.includes("# Article") && ${preview}`);
    assert.equal(existsSync(path.join(workspace, "late.png")), false);
    await evaluate(`document.querySelector("button:has(.lucide-columns-2)").click()`);
    await wait("visible split preview", `${preview}.closest("[data-note-preview]").clientWidth > 0`);
    await wait("initial missing image", `${preview}.complete && !${preview}.naturalWidth`);
    await drop(list, [image]);
    await wait("automatic preview refresh", `${preview}?.naturalWidth > 0 && ${preview}.clientWidth > 0`);
    assert.equal(await evaluate(body), "# Article![Pending](./late.png)");
    assert.deepEqual(readFileSync(path.join(workspace, "late.png")), readFileSync(image));
    assert.equal(readFileSync(path.join(workspace, "article.md"), "utf8"), markdown);
    assert.equal(await evaluate(`!!${row("late.png")}`), false);
    await chooseType("all");
    await wait("visible attachment", `!!${row("late.png")}`);
    await checkFileIcon(row("late.png"), "image");
    const datesAligned = await evaluate(`Array.from(document.querySelectorAll('${list}')).every(button => {
      const title = button.querySelector(".truncate").getBoundingClientRect();
      const date = button.querySelector("time").getBoundingClientRect();
      return date.left === title.left && date.top >= title.bottom;
    })`);
    assert.ok(datesAligned, "dates must start below the file name for both notes and attachments");
    assert.equal(await evaluate('!!document.querySelector("[data-note-item] :is(img, video)")'), false);
    const preference = JSON.stringify("file-filter:" + workspace.replaceAll("\\", "/"));
    assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem(${preference})).types`), []);
    await chooseType("markdown");
    await wait("hidden attachment", `!${row("late.png")}`);
    await evaluate(`document.querySelector('input[role="combobox"]').focus()`);
    await web.insertText("late.png");
    const result = `document.querySelector('[role="option"][data-result-id="late.png"]')`;
    await wait("hidden file search", result);
    await checkFileIcon(result, "image");
    await evaluate(`${result}.click()`);
    const picture = `document.querySelector('[data-active-note] img[alt="late.png"]')`;
    const pictureWidth = `${picture}.getBoundingClientRect().width`;
    await wait("attachment preview", `${picture}?.naturalWidth > 0 && ${pictureWidth} > 0`);
    await checkFileIcon(breadcrumbs, "image");
    await wait("temporary file from search", `!!${row("late.png")}?.querySelector("[data-temporary-marker]")`);
    await checkToolbar("image");
    const point = await center(picture);
    const initialWidth = await evaluate(pictureWidth);
    await web.debugger.sendCommand("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      ...point,
      deltaX: 0,
      deltaY: -100
    });
    await wait("wheel zoom", `${pictureWidth} > ${initialWidth} * 1.1`);
    await evaluate(`document.querySelector("[data-settings-toggle]").click()`);
    await wait(
      "settings tabs",
      `document.querySelectorAll('[data-settings-page]:focus-within [role="tab"]').length === 6`
    );
    await checkToolbar("settings");
    web.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    web.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await wait("return from settings", `!document.querySelector("[data-settings-page]") && ${picture}?.naturalWidth`);
    assert.ok((await evaluate(pictureWidth)) > initialWidth * 1.1, "settings must preserve zoom");
    await evaluate(`${picture}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await wait("fit image again", `Math.abs(${pictureWidth} - ${initialWidth}) < 1`);
    assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem(${preference})).types`), ["markdown"]);
    await evaluate(`${row("article")}.click()`);
    await wait("return to note", `${body}?.includes("# Article")`);
    await wait("temporary row dismissed", `!${row("late.png")} && !document.querySelector("[data-temporary-file]")`);
    const query = (name) => `document.querySelector(${JSON.stringify(name)})`;
    const openImage = async () => {
      await evaluate(`document.querySelector('input[role="combobox"]').focus()`);
      await web.insertText("late.png");
      await wait("hidden file search", result);
      await evaluate(`${result}.click()`);
      await wait("open image", `${picture}?.naturalWidth>0 && ${pictureWidth}>0`);
    };
    await openImage();
    await wait("return to image", query("[data-preview-zoom]"));
    await evaluate(`${query("[data-preview-zoom]")}.click()`);
    await wait("actual size", query('[data-zoom-option="1"]'));
    await evaluate(`${query('[data-zoom-option="1"]')}.click()`);
    await wait("image at 100%", `${pictureWidth}===1024`);
    await evaluate(`${row("article")}.click()`);
    await wait("before restoring image", `${body}?.includes("# Article")`);
    await openImage();
    await wait("restored scale", `${picture}?.naturalWidth && ${pictureWidth}===1024`);
    await evaluate(`${row("article")}.click()`);
    await wait("back to editing", `${body}?.includes("# Article")`);
    await drop(".cm-line", [image]);
    await wait("relative link with collision name", `${body}?.includes("![late (1)](./late%20%281%29.png)")`);
    assert.deepEqual(readFileSync(path.join(workspace, "late (1).png")), readFileSync(image));
    assert.equal(readFileSync(article, "utf8"), markdown);

    await drop(list, [folder]);
    await chooseType("all");
    await wait("nested attachment", `!!${row("gallery.png")}`);
    assert.deepEqual(readFileSync(path.join(workspace, "media", "nested", "gallery.png")), readFileSync(image));

    const gallery = row("gallery.png");
    // Drop on the empty final line, never inside the previous link on a narrow split panel.
    const to = await center('document.querySelector(".cm-content > .cm-line:last-child")');
    const from = await center(gallery);
    const mouse = (type, point) =>
      web.debugger.sendCommand("Input.dispatchMouseEvent", {
        type,
        ...point,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1
      });
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { ...from, x: from.x + 16 });
    await wait(
      "active attachment drag",
      `${gallery}.closest("[data-note-item]").getAttribute("aria-pressed") === "true"`
    );
    await mouse("mouseMoved", to);
    await wait(
      "editor drop target",
      `Array.from(document.querySelectorAll('[aria-live]')).some(el => el.textContent.includes("editor-drop-open"))`
    );
    await mouse("mouseReleased", to);
    await wait("internal drag reference", `${body}?.includes("![gallery](./media/nested/gallery.png)")`);
    assert.equal(existsSync(path.join(workspace, "gallery.png")), false);
    await wait("saved relative references", () => {
      const saved = readFileSync(path.join(workspace, "article.md"), "utf8");
      return (
        saved.includes("./late%20%281%29.png") &&
        saved.includes("./media/nested/gallery.png") &&
        saved.includes("![Pending](./late.png)") &&
        !saved.includes(root)
      );
    });

    // Reordering a scrolled, virtualized list must not restore its previous measured offset.
    const collection = path.join(root, "chapters");
    mkdirSync(collection);
    for (let i = 1; i <= 80; i++) writeFileSync(path.join(collection, `part-${i}.txt`), String(i));
    await drop(list, [collection]);
    const viewport = `document.querySelector('[data-note-item]').closest('[data-slot="scroll-area-viewport"]')`;
    await wait("long file list", `${viewport}.scrollHeight > 4200`);
    await evaluate(`${viewport}.scrollTop = 1800`);
    await wait("scrolled rows", `Number(document.querySelector("[data-note-item]").dataset.index) > 10`);
    await evaluate(`document.querySelector("[data-file-sort-trigger]").click()`);
    const options = `document.querySelectorAll('[data-file-sort-menu] [role="menuitemradio"]')`;
    await wait("sort and display options", `${options}.length === 7`);
    assert.equal(await evaluate(`${options}[2].ariaChecked`), "true");
    assert.equal(await evaluate(`${options}[4].ariaChecked`), "true");
    assert.equal(await evaluate(`${options}[5].ariaChecked`), "true");
    const firstVisible = `(() => {
      const top = ${viewport}.getBoundingClientRect().top;
      return Array.from(document.querySelectorAll('[data-note-item]')).find(el => el.getBoundingClientRect().bottom > top)?.dataset.index;
    })()`;
    const anchor = await evaluate(firstVisible);
    assert.ok(Number(anchor) > 10);
    const atAnchor = `${firstVisible} === ${JSON.stringify(anchor)}`;
    const rowHeight = `document.querySelector('${list}').clientHeight`;
    const standardHeight = await evaluate(rowHeight);
    await evaluate(`${options}[6].click()`);
    await wait("compact layout keeps the same file in view", `${atAnchor} && ${rowHeight} < ${standardHeight}`);
    assert.equal(await evaluate('!!document.querySelector("[data-note-item] time")'), false);
    assert.equal(await evaluate(`${options}[6].ariaChecked`), "true");
    await evaluate(`${options}[5].click()`);
    await wait(
      "restored dates and scroll position",
      `${atAnchor} && Math.abs(${viewport}.scrollTop - 1800) <= 1 && document.querySelector("[data-note-item] time")`
    );
    await evaluate(`${options}[0].click()`);
    await wait(
      "name descending from top",
      `${viewport}.scrollTop === 0 && ${row("start")}?.closest("[data-note-item]").dataset.index === "0"`
    );
    await evaluate(`${options}[3].click()`);
    const titles = `Array.from(document.querySelectorAll('${list} .truncate'), el => el.textContent)`;
    await wait("ascending names", `${titles}[0] === "article"`);
    assert.deepEqual(await evaluate(`${titles}.slice(0, 6)`), [
      "article",
      "gallery.png",
      "late (1).png",
      "late.png",
      "part-1.txt",
      "part-2.txt"
    ]);
    assert.ok(await evaluate(`${body}.includes("# Article")`), "sorting must preserve the open note");

    await evaluate('document.querySelector("[data-file-sort-trigger]").click()');
    await wait("sort menu closed", `!${options}.length`);
    const listTop = `${viewport}.getBoundingClientRect().top`;
    const initialTop = await evaluate(listTop);
    await evaluate(`${viewport}.scrollTop = 1800`);
    await wait("scrolled sorted rows", `Number(document.querySelector("[data-note-item]").dataset.index) > 10`);
    await evaluate(`${filter}.click()`);
    const choose = async (selector) => {
      const element = `document.querySelector(${JSON.stringify(selector)})`;
      await wait(selector, element);
      await evaluate(`${element}.click()`);
    };
    const typeRows = (container) => `Array.from(document.querySelectorAll("${container} [data-file-type]"), el => {
      const label = el.querySelector(".truncate");
      return [el.dataset.fileType, el.offsetLeft, el.offsetTop, label.scrollWidth <= label.clientWidth];
    })`;
    const checkColumn = async (container, count) => {
      const rows = typeRows(container);
      await wait(container, `${rows}.length === ${count}`);
      const positions = await evaluate(rows);
      assert.equal(new Set(positions.map((item) => item[1])).size, 1);
      assert.equal(new Set(positions.map((item) => item[2])).size, count);
      assert.ok(
        positions.every((item) => item[3]),
        "file type labels should fit without truncation"
      );
      return positions;
    };
    const positions = await checkColumn("[data-file-types]", 8);
    await choose("[data-file-type=plainText]");
    await wait("plain text category", `${titles}[0] === "part-1.txt"`);
    await choose("[data-file-type=image]");
    await wait("combined categories", `${titles}[0] === "gallery.png" && ${titles}[3] === "part-1.txt"`);
    assert.deepEqual(
      await evaluate(typeRows("[data-file-types]")),
      positions,
      "multi-select should keep all menu items in place"
    );
    assert.equal(await evaluate(listTop), initialTop, "selecting categories should not change the list layout");
    // Move diagonally across the lower filters to the last submenu row, then select two types.
    const moreTypes = 'document.querySelector("[data-file-more-types]")';
    const modified = 'document.querySelector("[data-file-modified]")';
    const move = (x, y) => web.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const start = await center(moreTypes);
    const modifiedTop = await evaluate(`${modified}.getBoundingClientRect().top`);
    await move(start.x - 5, start.y);
    await move(start.x, start.y);
    const extras = await checkColumn("[data-file-more-types-menu]", 6);
    const last = await center('document.querySelector("[data-file-type=archive]")');
    for (let step = 1; step <= 12; step++) {
      await move(start.x + ((last.x - start.x) * step) / 12, start.y + ((last.y - start.y) * step) / 12);
      await delay(16);
    }
    await wait("last row still accessible", 'document.querySelector("[data-file-type=archive]:hover")');
    await choose("[data-file-type=archive]");
    await choose("[data-file-type=audio]");
    await wait(
      "two more types selected",
      `${moreTypes}.textContent.includes("2") && ${moreTypes}.ariaExpanded === "true"`
    );
    assert.deepEqual(await evaluate(typeRows("[data-file-more-types-menu]")), extras);
    assert.equal(await evaluate(`${modified}.getBoundingClientRect().top`), modifiedTop);
    assert.equal(await evaluate(listTop), initialTop);
    await web.debugger.sendCommand("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      windowsVirtualKeyCode: 27
    });
    await wait(
      "more types closed",
      `!document.querySelector("[data-file-more-types-menu]") && ${moreTypes}.textContent.includes("2")`
    );
    await choose("[data-file-extensions]");
    await wait("text filter icon", `document.querySelector('[data-file-type=".txt"] [data-file-icon="document"]')`);
    await choose('[data-file-type=".txt"]');
    await wait("first sorted text file", `${viewport}.scrollTop === 0 && ${titles}[0] === "part-1.txt"`);
    assert.equal(await evaluate(`${moreTypes}.textContent.includes("2")`), false, "extensions replace type selections");
    await choose('[data-file-type=".png"]');
    await wait("extension union", `${titles}[0] === "gallery.png" && ${titles}[3] === "part-1.txt"`);
    assert.equal(await evaluate(listTop), initialTop, "extension filters must not push the list down");
    assert.equal(await evaluate(`${filter}.hasAttribute("data-filtered")`), true);
    await web.debugger.sendCommand("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      windowsVirtualKeyCode: 27
    });
    await wait("extension menu closed", `document.querySelectorAll("[data-file-filter-menu]").length === 1`);
    await choose("[data-file-pinned]");
    await wait("no matching pinned items", `!document.querySelector("[data-note-item]")`);
    await choose("[data-file-filter-clear]");
    await wait("clear preserves sort", `${titles}[0] === "article" && ${titles}[4] === "part-1.txt"`);
    assert.equal(await evaluate(`${filter}.hasAttribute("data-filtered")`), false);
    await evaluate(`${filter}.click()`);
    await choose("[data-file-type=image]");
    await evaluate(`${filter}.click()`);
    await wait(
      "closed menu with active filter",
      `!${titles}.includes("article") && ${filter}.hasAttribute("data-filtered") && !document.querySelector("[data-file-filter-menu]")`
    );
    assert.equal(await evaluate(listTop), initialTop, "the filtered list must stay below the same toolbar");
    await evaluate(`${filter}.click()`);
    await choose("[data-file-filter-clear]");
    await wait(
      "menu reset preserves sort",
      `!${filter}.hasAttribute("data-filtered") && ${titles}[0] === "article" && ${titles}[4] === "part-1.txt"`
    );
    assert.ok(await evaluate(`${body}.includes("# Article")`), "filtering must preserve the open draft");
  } finally {
    web.debugger.detach();
  }
}

const fail = (error) => {
  console.error(error);
  app.exit(1);
};
const timeout = setTimeout(() => fail(new Error("Attachment smoke timed out")), 30000);
app.once("will-quit", () => clearTimeout(timeout));
app.once("browser-window-created", (_event, window) => {
  window.webContents.once("did-finish-load", async () => {
    try {
      await exercise(window);
      console.log("Desktop attachment smoke passed");
      app.quit();
    } catch (error) {
      fail(error);
    }
  });
});
await import("../apps/desktop/out/main/index.js");
