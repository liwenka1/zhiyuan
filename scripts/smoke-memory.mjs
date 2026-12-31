// Exercise parallel connections using a temporary desktop profile. Live turns
// use the logged-in CLI only when explicitly enabled, with synthetic data only.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard } from "electron";
import { seedConnection } from "./connection-fixture.mjs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const live = process.env.ZHIYUAN_MEMORY_LIVE === "1";
const originalEnv = { ...process.env };
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "zy-memory-")));
const workspace = path.join(root, "Workspace");
const adapter = fileURLToPath(new URL("../skills/zhiyuan-notes/scripts/zhiyuan.mjs", import.meta.url));
for (const key of Object.keys(process.env))
  if (/^(CODEX_|OPENAI_|ELECTRON_RENDERER_URL)/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
const fixture = seedConnection(root);
mkdirSync(workspace);

const marker = () => randomBytes(6).toString("hex");
const names = ["QA", "Design"];
const common = marker(),
  before = marker(),
  updated = marker(),
  design = marker(),
  hidden = marker();
writeFileSync(path.join(workspace, "alpha.md"), "Start");
writeFileSync(path.join(workspace, "private.md"), hidden);
if (live) {
  const bin = path.join(root, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  process.env.TEST_USER_HOME = originalEnv.HOME;
  process.env.TEST_CODEX_HOME = originalEnv.CODEX_HOME || path.join(originalEnv.HOME, ".codex");
  const executable = originalEnv.PATH.split(path.delimiter)
    .map((dir) => path.join(dir, "codex"))
    .find((p) => path.isAbsolute(p) && existsSync(p));
  assert.ok(executable, "Live memory tests require the Codex CLI on PATH.");
  process.env.TEST_CODEX_BIN = executable;
  writeFileSync(
    path.join(bin, "codex"),
    '#!/bin/sh\n[ "$1" = "exec" ] || exit 1\nexport HOME="$TEST_USER_HOME" CODEX_HOME="$TEST_CODEX_HOME"\nexec "$TEST_CODEX_BIN" "$@"\n',
    { mode: 0o700 }
  );
}
process.argv = [process.execPath, fileURLToPath(import.meta.url), path.join(workspace, "alpha.md")];
let copied = false;
clipboard.writeText = () => {
  copied = true;
};
const children = new Set();
function track(child) {
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}
async function client() {
  const child = track(
    spawn(process.execPath, [adapter, "mcp"], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["pipe", "pipe", "inherit"]
    })
  );
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const initialThread = randomUUID();
  async function call(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const row = await lines.next();
    assert.ok(!row.done);
    const response = JSON.parse(row.value);
    assert.equal(response.id, id);
    return response.result;
  }
  await call("initialize", { protocolVersion: "2025-06-18" });
  return async (method, args = {}, expectError = false, thread = initialThread) => {
    const result = await call("tools/call", {
      name: "zhiyuan_" + method,
      arguments: args,
      _meta: { callId: randomUUID(), "x-codex-turn-metadata": { thread_id: thread, turn_id: randomUUID() } }
    });
    assert.equal(
      result.isError,
      expectError,
      method + " failed expectation " + (result.isError ? result.content[0].text : "")
    );
    if (!expectError) return JSON.parse(result.content[0].text);
  };
}
async function wait(test, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await test()) return;
    await delay(50);
  }
  throw new Error("Timed out waiting for " + label);
}
async function exercise(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  async function shot(name) {
    if (!process.env.ZHIYUAN_SHOTS) return;
    await delay(230);
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
  }
  web.setBackgroundThrottling(false);
  const js = (code) => web.executeJavaScript(code);
  const query = (s) => "document.querySelector(" + JSON.stringify(s) + ")";
  const has = (s) => wait(() => js("!!" + query(s)), s);
  const click = async (s) => {
    await has(s);
    await js(query(s) + ".click()");
  };
  const choose = (selector, name, action = "") =>
    js(
      "Array.from(document.querySelectorAll(" +
        JSON.stringify(selector) +
        ")).find(n=>n.textContent.includes(" +
        JSON.stringify(name) +
        "))" +
        action
    );
  const sessions = () => js("window.api.collaboration.inbox().then(({value})=>value.sessions)");
  await wait(() => existsSync(path.join(root, ".agents", ".zhiyuan-inbox")), "request inbox");
  await has("[data-active-note] .cm-content");
  fixture.verify(path.dirname(path.dirname(adapter)), process.execPath);
  const call = (method, args) => js("window.api.collaboration." + method + "(" + JSON.stringify(args) + ")");
  const grant = async (args) => {
    const result = await call("start", args);
    assert.ok(result.ok);
    return { task: result.value.task };
  };
  const decide = (task, id) => call("decide", { task, id, batch: [id], decision: "accept" });
  const seed = await client();
  const mem = (a = { type: "list" }) =>
    js(
      "window.api.collaboration.memory(" +
        JSON.stringify(workspace) +
        "," +
        JSON.stringify(a) +
        ").then(x=>{if(!x.ok)throw Error(x.error.message);return x.value})"
    );
  const fill = async (sel, value) => {
    await has(sel);
    await js(
      "(()=>{const e=" +
        query(sel) +
        ";Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e," +
        JSON.stringify(value) +
        ");e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()"
    );
  };
  const submit = async (s) => {
    await wait(() => js("!" + query(s) + "?.disabled && !!" + query(s)), s + " enabled");
    await click(s);
  };
  const no = (sel) => wait(() => js("!" + query(sel)), sel + " dismissed");
  const base = await grant({
    scope: "note",
    folder: "",
    ids: ["alpha.md"],
    goal: "Keep the connection recovery action hidden after a successful automatic update."
  });
  const initial = (await seed("catalog", base)).items[0];
  const change = await seed("edit", {
    ...base,
    ref: initial.ref,
    version: initial.version,
    text: "On startup, update in the background. Only show Repair after update failure.",
    reason: "When the window regains focus, do not retry a failed update."
  });
  assert.ok((await decide(base.task, change.id)).ok);
  await call("stop", base.task);
  await click("[data-collaboration-toggle]");
  await has("[data-remember-revision]");
  await click("[data-role-tab]");
  await has("[data-role-pane]");
  for (const name of names) {
    await click("[data-new-role]");
    await fill("[data-role-name]", name);
    await fill("[data-role-instructions]", "Review from the " + name + " perspective.");
    if (name === names[0]) {
      await click("[data-files-toggle]");
      await no("[data-role-pane]");
      await click("[data-collaboration-toggle]");
      await has("[data-local-draft]");
      assert.equal(await js(query("[data-role-name]") + ".value"), name);
      assert.equal((await mem()).roles.length, 0);
      // The native close handshake must be re-armed after declining. Try twice.
      await js(
        "window.__savedConfirm=window.confirm;window.__declines=0;window.confirm=()=>{window.__declines++;return false};void 0"
      );
      try {
        for (const n of [1, 2]) {
          win.close();
          await wait(() => js("window.__declines === " + n), "cancel close " + n, 3000);
          await delay(100);
          assert.equal(win.isDestroyed(), false);
          assert.equal(await js(query("[data-role-name]") + ".value"), name);
        }
        const otherRoot = path.join(root, "another-workspace");
        mkdirSync(otherRoot);
        const pathInOther = path.join(otherRoot, "other.md");
        writeFileSync(pathInOther, "# Not opened");
        web.send("workspace:external-open", { workspacePath: otherRoot, filePath: pathInOther });
        await wait(() => js("window.__declines===3"), "cancel workspace change");
        await delay(120);
        assert.equal(await js(query("[data-role-name]") + "?.value"), name);
        assert.equal((await mem()).roles.length, 0);
      } finally {
        await js("window.confirm=window.__savedConfirm;void 0");
      }
      console.log("Cancelled two native closes and a workspace switch without navigating away from the unsaved draft.");
    }
    await submit("[data-save-role]");
    await no("[data-save-role]");
  }
  if (!live) {
    const draft =
      "只有自动更新失败时才显示修复入口，保留用户已有的连接设置。\n\n" +
      "回归时检查启动、切换窗口和取消授权。".repeat(18);
    await click("[data-new-memory]");
    await fill("[data-memory-title]", "连接失败时的提示");
    await fill("[data-memory-text]", draft);
    const area = query("[data-memory-text]");
    await js(
      "((e)=>{e.focus();e.setSelectionRange(5,12);e.dispatchEvent(new Event('select'));e.scrollTop=47;e.dispatchEvent(new Event('scroll'))})(" +
        area +
        ")"
    );
    const top = await js(area + ".scrollTop");
    assert.ok(top > 0);
    for (const target of ["[data-files-toggle]", "[data-git-toggle]"]) {
      await click(target);
      await no("[data-role-pane]");
      await click("[data-collaboration-toggle]");
      await has("[data-local-draft]");
      assert.equal(await js(area + ".value"), draft);
      assert.deepEqual(await js("((e)=>[e.selectionStart,e.selectionEnd,e.scrollTop])(" + area + ")"), [5, 12, top]);
    }
    await js(area + ".scrollTop=0");
    await shot("retained-draft");
    await js(
      "window.__savedConfirm=window.confirm;window.confirm=()=>true;window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));window.confirm=window.__savedConfirm;void 0"
    );
    await no("[data-memory-editor]");
    await click("[data-new-memory]");
    await has("[data-memory-text]");
    assert.equal(await js(area + ".value"), "");
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))");
    await no("[data-memory-editor]");
    assert.equal((await mem()).entries.length, 0);
    console.log("Preserved draft, caret and scroll over two round trips. Confirmed discard reopened an empty form.");
  }
  const roles = (await mem()).roles;
  const roleId = (name) => roles.find((r) => r.name === name).id;
  const chooseRole = (name) => click(name ? '[data-role-row="' + roleId(name) + '"]' : "[data-role-project]");
  async function save(name, title, text) {
    await chooseRole(name);
    await click("[data-new-memory]");
    await fill("[data-memory-title]", title);
    await fill("[data-memory-text]", text);
    if (title === "Do not grant") {
      await js(query("[data-memory-text]") + ".setSelectionRange(2,5)");
      await js(query("[data-memory-text]") + ".dispatchEvent(new Event('select'))");
      await click("[data-memory-portable]");
      await js(
        "window.__oldConfirm=window.confirm; window.confirm=()=>{window.__declined=true;return false};window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))"
      );
      assert.equal(await js("window.confirm=window.__oldConfirm;window.__declined"), true);
      await click("[data-git-toggle]");
      await no("[data-role-pane]");
      await click("[data-collaboration-toggle]");
      await has("[data-local-draft]");
      assert.equal(await js(query("[data-memory-text]") + ".selectionStart"), 2);
      assert.equal(await js(query("[data-memory-portable]") + ".checked"), false);
      await chooseRole("Design");
      await no("[data-resume-draft]");
      await chooseRole(name);
      await click("[data-resume-draft]");
      const other = '[data-role-row="' + roleId("Design") + '"]';
      await js(query("[data-memory-text]") + ".focus()");
      await js(query("[data-memory-text]") + ".setSelectionRange(1,4)");
      await menus.open(other);
      await menus.dismiss();
      await has("[data-local-draft]");
      for (const active of [false, true]) {
        await menus.open(other);
        await menus.choose("[data-disable-role]");
        await wait(async () => (await mem()).roles.find((r) => r.id === roleId("Design")).active === active, "toggle");
        assert.equal(await js(query("[data-memory-text]") + ".value"), text);
        assert.equal(await js(query("[data-memory-text]") + ".selectionStart"), 1);
        assert.equal(await js(query("[data-memory-text]") + ".selectionEnd"), 4);
        assert.equal(
          await js("document.activeElement === " + query("[data-memory-text]")),
          true,
          "stay in memory editor after toggling another role"
        );
      }
      assert.equal((await mem()).entries.length, 3);
    }
    if (!name) await click("[data-memory-portable]");
    await submit("[data-save-memory]");
    await no("[data-save-memory]");
  }
  await save(null, "Startup", "Automatic update, Repair on failure. Project marker " + common);
  await save("QA", "Regression", "Do not retry on focus. First QA marker " + before);
  await save("Design", "Recovery", "Show guidance on failure. Design marker " + design);
  await save("QA", "Do not grant", "Unselected " + hidden);
  const selectedRole = '[data-role-row="' + roleId("QA") + '"]';
  const designRow = '[data-role-row="' + roleId("Design") + '"]';
  await menus.open(designRow);
  await has(selectedRole + "[aria-current=true]");
  await menus.dismiss();
  await has(selectedRole + "[aria-current=true]");
  const selectedEntry = await js(query("[data-memory-detail]") + ".dataset.memoryDetail");
  const otherEntry = (await mem()).entries.find((x) => x.versions.at(-1).title === "Startup");
  for (const active of [false, true]) {
    await menus.open('[data-memory-row="' + otherEntry.id + '"]');
    await menus.choose("[data-toggle-entry]");
    await wait(
      async () => (await mem()).entries.find((e) => e.id === otherEntry.id).versions.at(-1).active === active,
      "toggle memory"
    );
    assert.equal(await js(query("[data-memory-detail]") + ".dataset.memoryDetail"), selectedEntry);
  }
  await shot("roles");
  await click("[data-preview-memory]");
  await fill("[data-memory-goal]", "Review regression");
  await click("[data-toggle-memory]");
  assert.equal(await js("document.querySelectorAll('[data-memory-check]:checked').length"), 3);
  const unselected = (await mem()).entries.find((e) => e.versions.at(-1).title === "Do not grant");
  await click('[data-memory-check="' + unselected.id + '"]');
  assert.equal(await js("document.querySelectorAll('[data-memory-check]:checked').length"), 2);
  assert.ok(!String(await js(query("[data-memory-prompt]") + ".textContent")).includes(before));
  await shot("memory-preview");
  assert.equal((await mem()).entries.length, 4);
  await click("[data-chat-tab=false]");
  await menus.open("[data-history-task]");
  await menus.choose("[data-menu-remember]");
  await has("[data-include-list]:not(:checked)");
  assert.equal(await js("!!document.querySelector('[data-include-body]')"), false);
  assert.equal(
    await js(query("[data-extraction-text]") + ".innerText"),
    "Keep the connection recovery action hidden after a successful automatic update."
  );
  await click("[data-chat-tab=false]");
  await menus.open("[data-revision]");
  await menus.choose("[data-menu-remember-file]");
  await has("[data-include-body]:not(:checked)");
  assert.match(await js(query("[data-extraction-text]") + ".innerText"), /regains focus/);
  await click("[data-chat-tab=false]");
  await click("[data-remember-revision]");
  await has("[data-run-extract]");
  await click("[data-include-body]");
  await click("[data-attachment-preview] summary");
  assert.ok(await js(query("[data-attachment-preview]") + ".textContent.includes('Only show Repair')"));
  assert.ok(!(await js(query("[data-attachment-preview]") + ".textContent.includes(" + JSON.stringify(hidden) + ")")));
  await shot("source");
  if (live) {
    await click("[data-run-extract]");
    await wait(
      async () => {
        if (await js("!!document.querySelector('[data-role-pane] [role=alert]')"))
          throw Error("Live extraction failed");
        return js("!!document.querySelector('[data-confirm-source]')");
      },
      "extracted suggestion",
      185000
    );
    const drafts = (await mem()).suggestions;
    assert.equal(drafts.length, 1);
    assert.ok(drafts[0].source.quote && drafts[0].source.revision && drafts[0].source.digest);
    assert.equal((await mem()).entries.length, 4);
    await fill("[data-memory-title]", "Startup lesson");
    await fill("[data-memory-text]", drafts[0].text + " Project marker " + common);
    console.log("Live extraction produced a source-checked, unapproved draft.");
  } else {
    await click("[data-manual-memory]");
    await fill("[data-memory-title]", "Focus review");
    await fill("[data-memory-text]", "Check the focus path.");
  }
  await click("[data-confirm-source]");
  await submit("[data-save-memory]");
  await no("[data-save-memory]");
  assert.equal((await mem()).entries.length, 5);
  const sensitive = (await mem()).entries.find((e) => e.versions[0].sources[0].kind === "task");
  assert.ok(sensitive);
  await click("[data-chat-tab=false]");
  const agreement = live ? "Startup lesson" : "Startup";
  const approve = async (name, propose = false) => {
    await wait(() => choose("[data-access-request]", name, "?.textContent"), "incoming " + name, live ? 95000 : 12000);
    await choose("[data-access-request]", name, '.querySelector("[data-review-request]").click()');
    await fill("[data-share-role]", roleId(name));
    assert.equal(await js(query("[data-scope=materials]") + ".checked"), true);
    assert.equal(await js("document.querySelectorAll('[data-memory-check]:checked').length"), 0);
    const entries = (await mem()).entries;
    for (const title of [agreement, name === "QA" ? "Regression" : "Recovery"]) {
      const row = entries.find((e) => e.versions.at(-1).title === title);
      await click('[data-memory-check="' + row.id + '"]');
    }
    if (propose) {
      await fill("[data-share-role]", roleId("Design"));
      assert.equal(await js("document.querySelectorAll('[data-memory-check]:checked').length"), 0);
      await fill("[data-share-role]", roleId(name));
      for (const title of [agreement, "Regression"]) {
        const row = entries.find((e) => e.versions.at(-1).title === title);
        await click('[data-memory-check="' + row.id + '"]');
      }
      await click("[data-share-suggest]");
      await shot("access");
    }
    await submit("[data-start-task]");
    await no("[data-collaboration-panel]");
  };
  const review = async () => {
    await click("[data-role-tab]");
    await chooseRole("QA");
    await click("[data-memory-draft]");
    await has("[data-confirm-replace]");
    await click("[data-confirm-source]");
    assert.equal(await js(query("[data-save-memory]") + ".disabled"), true);
    await shot("compare");
    await click("[data-confirm-replace]");
    await submit("[data-save-memory]");
    await no("[data-save-memory]");
    await click("[data-old-memory]");
    assert.ok(await js(query("[data-memory-detail]") + ".innerText.includes(" + JSON.stringify(before) + ")"));
    assert.ok(await js(query("[data-memory-detail]") + ".innerText.includes(" + JSON.stringify(updated) + ")"));
    await click("[data-chat-tab=false]");
  };
  const check = async (expectedMarker, notAllowed, body) => {
    assert.ok(body.includes(common) && body.includes(expectedMarker), "missing authorized item");
    for (const token of [hidden, ...notAllowed])
      assert.ok(!body.includes(token), "other role, unselected or obsolete content seen");
  };
  if (live) {
    const run = async (name, propose = false) => {
      const client = liveClient(name, propose);
      await approve(name, propose);
      return client;
    };
    const workers = names.map((n, i) => liveClient(n, i === 0));
    await approve("QA", true);
    await approve("Design");
    const results = await Promise.all(workers);
    for (const [i, response] of results.entries()) {
      assert.ok(response.ok, "Live role invocation failed");
      for (const body of [response.catalog, response.answer])
        await check(i ? design : before, i ? [before, updated] : [design, updated], body);
    }
    assert.equal((await mem()).suggestions.length, 1);
    console.log(
      "Parallel live conversations retrieved only their chosen statements. The authorized client proposed one update."
    );
    await review();
    for (const s of await sessions()) await call("stop", s.task);
    const fresh = await run("QA");
    assert.ok(fresh.ok);
    for (const body of [fresh.catalog, fresh.answer]) await check(updated, [before, design], body);
    console.log("Fresh live conversation retrieved v2 without the superseded v1, original thread or unselected items.");
  } else {
    const alice = randomUUID(),
      bob = randomUUID();
    async function open(thread, name, propose = false) {
      const { ticket } = await seed("request", { goal: name, role: name }, false, thread);
      await approve(name, propose);
      const { task } = await seed("wait", { ticket }, false, thread);
      return { task };
    }
    const A = await open(alice, "QA", true),
      B = await open(bob, "Design");
    await check(before, [design], JSON.stringify(await seed("catalog", A, false, alice)));
    await check(design, [before], JSON.stringify(await seed("catalog", B, false, bob)));
    await seed("catalog", A, true, bob);
    await seed("read", { ...A, ref: "n1" }, true, alice);
    await seed("history", A, true, alice);
    await seed("knowledge", A, true, alice);
    await seed("context", A, true, alice);
    await seed("document", { ...A, ref: "d1" }, true, alice);
    await seed("create", { ...A, name: "bad.md", text: "must fail" }, true, alice);
    await seed("catalog", B, true, alice);
    const independent = await client();
    await independent("catalog", A, true, alice);
    const proposal = {
      scope: "role",
      ref: "m2",
      text: "Retry after relaunch. QA marker " + updated,
      title: "Regression"
    };
    await seed("suggest_memory", { ...B, ...proposal }, true, bob);
    await seed("suggest_memory", { ...A, ...proposal }, false, alice);
    await review();
    await seed("catalog", A, true, alice);
    await seed("catalog", B, false, bob);
    await call("stop", B.task);
    await seed("catalog", B, true, bob);
    const carol = randomUUID();
    const C = await open(carol, "QA");
    await check(updated, [before, design], JSON.stringify(await seed("catalog", C, false, carol)));
    console.log("Verified isolation by connection, thread, role and version and immediate revocation.");
  }
  const tasks = (await call("history")).value.items;
  assert.equal(tasks.length, 1, "Memory reads and proposals must not create file tasks");
  await click("[data-role-tab]");
  await chooseRole("QA");
  const test = (await mem()).entries.find((e) => e.versions.at(-1).title === "Regression");
  await click('[data-memory-row="' + test.id + '"]');
  await click("[data-old-memory]");
  await click("[data-restore-memory]");
  await wait(
    async () => (await mem()).entries.find((e) => e.id === test.id).versions.length === 3,
    "non-destructive restore"
  );
  const bad = await js(
    "Array.from(document.querySelectorAll('[data-role-pane], [data-task-list], [data-review-list]')).filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.tagName)"
  );
  assert.deepEqual(bad, []);
  await menus.open(designRow);
  await menus.choose("[data-copy-role]");
  await fill("[data-role-name]", "Design clone");
  await submit("[data-save-role]");
  await no("[data-save-role]");
  const clone = (await mem()).roles.find((r) => r.name === "Design clone");
  assert.ok(clone && clone.brief === roles.find((r) => r.name === "Design").brief);
  assert.ok(!(await mem()).entries.some((e) => e.role === clone.id));
  await menus.open('[data-role-row="' + clone.id + '"]');
  await menus.choose("[data-disable-role]");
  await wait(async () => !(await mem()).roles.find((r) => r.id === clone.id).active, "disable clone");
  await click('[data-role-row="' + roleId("QA") + '"]');
  await click('[data-memory-row="' + test.id + '"]');
  await js('document.documentElement.classList.add("dark")');
  await shot("memory-detail");
  if (!live) {
    const article = "Wiki/Startup checks.md";
    const knowledge = path.join(workspace, ".zhiyuan", "knowledge");
    const source = path.join(workspace, "alpha.md");
    const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
    mkdirSync(path.join(workspace, "Wiki"), { recursive: true });
    mkdirSync(knowledge, { recursive: true });
    const otherArticle = "Wiki/Different topic.md";
    writeFileSync(path.join(workspace, otherArticle), "# Different topic\n\nStart with a clean profile.");
    writeFileSync(path.join(workspace, article), "# Startup checks\n\nStart with a clean profile.");
    writeFileSync(
      path.join(knowledge, "index.json"),
      JSON.stringify({
        files: { "alpha.md": randomUUID() },
        topics: [article, otherArticle].map((article) => ({
          file: article,
          version: digest(path.join(workspace, article)),
          updated: Date.now(),
          aliases: [],
          sources: [{ file: "alpha.md", version: digest(source), summary: "Startup" }],
          citations: [{ file: "alpha.md", loc: "L1", text: "Start" }]
        }))
      })
    );
    await click("[data-knowledge-entry]");
    await click("[data-kb-row=topic]");
    await has("[data-kb-topic]");
    const selectExcerpt = () =>
      js(
        `(()=>{const el=document.querySelector('[data-topic-file]');const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode()){if(n.data.includes('Start with')){getSelection().setBaseAndExtent(n,0,n,10);return getSelection().toString()}}})()`
      );
    assert.equal(await selectExcerpt(), "Start with");
    await js("document.querySelectorAll('[data-kb-row=topic]')[1].dataset.other='true'");
    await menus.open("[data-other=true]");
    await menus.choose("[data-kb-remember]");
    await has("[data-memory-text]");
    assert.equal(await js(query("[data-memory-text]") + ".value"), "");
    await click("[data-knowledge-entry]");
    await click("[data-kb-row=topic]");
    await has("[data-topic-file]");
    assert.equal(await selectExcerpt(), "Start with");
    await menus.open("[data-kb-row=topic]");
    await menus.choose("[data-kb-remember]");
    await has("[data-memory-text]");
    assert.equal(await js(query("[data-memory-text]") + ".value"), "Start with");
    await fill("[data-memory-text]", "Start with a clean profile.");
    await click("[data-confirm-source]");
    await submit("[data-save-memory]");
    await no("[data-save-memory]");
    const wiki = async () => (await mem()).entries.find((e) => e.versions.at(-1).sources[0].kind === "wiki");
    assert.equal((await wiki()).stale, false);
    writeFileSync(source, "New baseline");
    assert.equal((await wiki()).stale, true);
    console.log("Reviewed a knowledge topic and withheld it after only the underlying source changed.");
  }
  assert.equal(copied, false);
  assert.equal(readFileSync(path.join(workspace, "private.md"), "utf8"), hidden);
  console.log(
    "Verified profile editor, access preview, extraction, adoption, replacement, old-version restore and narrow panes."
  );
}
function finish(error) {
  for (const child of children) child.kill();
  if (error)
    console.error(
      String(error.stack ?? error)
        .replace(/[a-f0-9]{48}/g, "[key]")
        .slice(0, 800)
    );
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  app.exit(error ? 1 : 0);
}
setTimeout(() => finish(new Error("Parallel smoke timeout")), live ? 510000 : 70000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_, win) => {
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setOpacity(0);
  win.setSize(1000, 620);
  win.webContents.once("did-finish-load", () => exercise(win).then(() => finish(), finish));
});
await import("../apps/desktop/out/main/index.js");

function liveClient(name, propose) {
  const cwd = path.join(root, "client-" + randomUUID());
  mkdirSync(cwd);
  const skill = readFileSync(path.join(root, ".agents", "skills", "zhiyuan-notes", "SKILL.md"), "utf8");
  const fresh = name === "QA" && !propose;
  if (fresh) {
    // No instructions, previous prompts or tool sequence in the fresh user's message.
    const here = path.join(cwd, ".agents", "skills", "zhiyuan-notes");
    mkdirSync(here, { recursive: true });
    writeFileSync(path.join(here, "SKILL.md"), skill);
  }
  const service = "mcp_servers.zhiyuan_notes.";
  const args = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--no-read-memories",
    "--no-subagents",
    "--json",
    "--web-search",
    "disabled",
    "-c",
    "features.shell_tool=false",
    "--effort",
    "low",
    "-s",
    "read-only",
    "-c",
    service + "command=" + JSON.stringify(process.execPath),
    "-c",
    service + "args=" + JSON.stringify([adapter, "mcp"]),
    "-c",
    service + 'default_tools_approval_mode="approve"',
    "-c",
    service +
      'env={ELECTRON_RUN_AS_NODE="1",ZHIYUAN_NOTES_ADAPTER="desktop-v1",HOME=' +
      JSON.stringify(root) +
      ",USERPROFILE=" +
      JSON.stringify(root) +
      "}",
    "-"
  ];
  const client = track(
    spawn("codex", args, { cwd, env: originalEnv, timeout: 170000, stdio: ["pipe", "pipe", "pipe"] })
  );
  client.stdin.end(
    fresh
      ? "$zhiyuan-notes 请向纸鸢申请使用角色「QA」。复查启动时的项目共识和回归经验，把两条当前记忆里的识别码（marker）原样列在最终答复里。只在此对话回复，不写文件，不回传，不要提建议或输出授权信息。仅使用纸鸢 MCP。"
      : skill +
          "\n\nControlled synthetic test, only use zhiyuan_notes MCP. Follow this request: use Zhiyuan role " +
          name +
          " for a fresh review of startup. Use zhiyuan_request once with role and goal both exactly '" +
          name +
          "'. Wait until approved, then read catalog. " +
          (propose
            ? "Propose exactly one update with zhiyuan_suggest_memory, scope role, ref for Regression, title Regression and text exactly 'Retry after relaunch. QA marker " +
              updated +
              "'. Do not include the new marker in the answer. "
            : "") +
          "Return the exact two CURRENT markers in the project and role statements in your final answer in chat. No reply tool, no files, no other operations or requests. Do not reveal tickets or keys."
  );
  let catalog = "",
    answer = "",
    completed = false;
  createInterface({ input: client.stdout }).on("line", (line) => {
    try {
      const ev = JSON.parse(line);
      if (ev.type === "item.completed" && ev.item.type === "mcp_tool_call") {
        console.log(name, ev.item.tool, ev.item.status);
        if (ev.item.tool === "zhiyuan_catalog") catalog += JSON.stringify(ev.item.result ?? null);
      }
      if (ev.type === "item.completed" && ev.item.type === "agent_message") answer = ev.item.text;
      if (ev.type === "turn.completed") completed = true;
    } catch {}
  });
  client.stderr.resume();
  return new Promise((resolve) =>
    client.once("close", (code) => resolve({ ok: code === 0 && completed, catalog, answer }))
  );
}
