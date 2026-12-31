// Offline integration test. The CLI, local MCP transport, app server and desktop
// are real. Only the Responses stream and the final OS URL launch are simulated.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard, shell } from "electron";
import { mkdtempSync, realpathSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { seedConnection } from "./connection-fixture.mjs";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "zy-turns-")));
const workspace = path.join(root, "纯代码 项目");
mkdirSync(workspace);
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
for (const key of Object.keys(process.env))
  if (/^(CODEX_|GIT_|OPENAI_|ELECTRON_RENDERER_URL)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  HOME: root,
  USERPROFILE: root,
  CODEX_HOME: path.join(root, ".codex"),
  HTTP_PROXY: "http://127.0.0.1:1",
  HTTPS_PROXY: "http://127.0.0.1:1",
  NO_PROXY: "127.0.0.1,localhost"
});
const fixture = seedConnection(root);
const { config } = fixture;
const bundle = fileURLToPath(new URL("../skills/zhiyuan-notes", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();
const file = path.join(workspace, "main.ts");
writeFileSync(file, "const mode = 1;\n");
writeFileSync(path.join(workspace, "private.ts"), "local\n");
git("init", "--quiet");
git("add", "main.ts");
git("-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-qm", "initial");
const head = git("rev-parse", "HEAD");
process.argv = [process.execPath, fileURLToPath(import.meta.url), workspace];
let handoff = "",
  opened = "",
  queue = [],
  sequence = 0,
  proc;
clipboard.writeText = (text) => {
  handoff = text;
};
shell.openExternal = async (url) => {
  assert.match(url, /^codex:\/\/threads\/[a-f0-9-]+$/);
  opened = url.split("/").pop();
};
let receivedContext;
let pauseAfterPatches = false;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  receivedContext = Buffer.concat(chunks).toString("utf8");
  if (pauseAfterPatches && !queue.length) {
    pauseAfterPatches = false;
    await delay(2700);
  }
  const index = ++sequence;
  const id = "resp" + index;
  const item = {
    id: "item" + index,
    ...(queue.shift() ?? {
      type: "message",
      role: "assistant",
      content: [
        {
          type: "output_text",
          text:
            index === 1
              ? "默认模式由 main.ts 中的 mode 控制，目前的值是 1。"
              : index === 5
                ? "已调整默认值，并补充了子模块入口。"
                : "已完成。"
        }
      ]
    })
  };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type, params) =>
    res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...params }) + "\n\n");
  send("response.created", { response: { id, status: "in_progress" } });
  send("response.output_item.added", { item });
  send("response.output_item.done", { item });
  send("response.completed", { response: { id, status: "completed", output: [item] } });
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const check = async (fn, label) => {
  for (let i = 0; i < 260; i++) {
    if (await fn()) return;
    await delay(50);
  }
  throw Error("Timed out waiting for " + label);
};
async function exercise(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  web.setBackgroundThrottling(false);
  const js = (expr) => web.executeJavaScript(expr);
  const el = (s) => "document.querySelector(" + JSON.stringify(s) + ")";
  const has = (s) => check(() => js("!!" + el(s)), s);
  const click = async (s) => {
    await has(s);
    await js(el(s) + ".click()");
  };
  const shot = async (name) => {
    if (!process.env.ZHIYUAN_SHOTS) return;
    await delay(250);
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
  };
  const activeScript = JSON.stringify(path.join(bundle, "scripts", "zhiyuan.mjs"));
  await check(
    () => readFileSync(config, "utf8").includes(activeScript),
    "automatic update before opening collaboration"
  );
  fixture.verify(bundle, process.execPath);
  console.log("Startup updated the installed skill and moved adapter without opening connection settings.");
  await check(
    () => js("document.querySelectorAll('[data-note-item]').length===2"),
    "pure code project defaults to all files"
  );
  await click("[data-file-filter-trigger]");
  await click("[data-file-type=markdown]");
  await click("[data-file-filter-trigger]");
  await has("[data-show-all-files]");
  await click("[data-show-all-files]");
  await check(() => js("document.querySelectorAll('[data-note-item]').length===2"), "clear an empty filter");
  await click("[data-collaboration-toggle]");
  await click("[data-new-task]");
  await has("[data-scope=materials]:checked");
  await has("[data-start-task]:disabled");
  await click("[data-scope=project]");
  await has("[data-scope=project]:checked");
  await click("[data-include-new]");
  assert.equal(await js('!!document.querySelector("[data-repair],[data-connect]")'), false);
  assert.equal(await js(el("[data-save-conversation]") + ".checked"), false);
  await click("[data-check-scope]");
  await click("[data-shared-note='private.ts']");
  await click("[data-check-scope]");
  await click("[data-save-conversation]");
  await js(
    "((el)=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'调整项目配置并验证默认值');el.dispatchEvent(new Event('input',{bubbles:true}))})(" +
      el("[data-note-goal]") +
      ")"
  );
  await shot("project-start");
  await click("[data-start-task]");
  await check(() => handoff.includes("zhiyuan-notes"), "copied key");
  const key = handoff.match(/[a-f0-9]{48}/)[0];
  writeFileSync(
    config,
    [
      'model_provider="offline"',
      'model="gpt-5.4"',
      "check_for_update_on_startup=false",
      "[analytics]",
      "enabled=false",
      "[model_providers.offline]",
      'name="Offline"',
      'base_url="http://127.0.0.1:' + server.address().port + '/v1"',
      'wire_api="responses"',
      "[projects." + JSON.stringify(workspace) + "]",
      'trust_level="trusted"',
      readFileSync(config, "utf8")
        .replace("check_for_update_on_startup = false\n", "")
        .replace("[mcp_servers.zhiyuan_notes]", '[mcp_servers.zhiyuan_notes]\ndefault_tools_approval_mode="approve"')
    ].join("\n")
  );
  proc = spawn("codex", ["app-server", "--stdio"], { cwd: workspace, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  let serial = 0;
  const send = (msg) => proc.stdin.write(JSON.stringify(msg) + "\n");
  const next = async () => {
    const row = await lines.next();
    assert.ok(!row.done, "Client closed");
    return JSON.parse(row.value);
  };
  async function call(method, params) {
    const id = ++serial;
    send({ id, method, params });
    while (true) {
      const result = await next();
      if (result.id !== id) continue;
      if (result.error) throw Error(method + " failed " + result.error.code + " " + result.error.message);
      return result.result;
    }
  }
  await call("initialize", { clientInfo: { name: "zhiyuan_smoke", version: "1.0" } });
  send({ method: "initialized" });
  const { thread } = await call("thread/start", {
    cwd: workspace,
    approvalPolicy: "never",
    sandbox: "workspace-write"
  });
  async function turn(text, tools = [], threadId = thread.id) {
    queue = tools.map((tool, i) => ({ ...tool, call_id: "call" + serial + "_" + i }));
    const result = await call("turn/start", { threadId, input: [{ type: "text", text }] });
    while (true) {
      const event = await next();
      if (event.method === "item/completed" && ["mcpToolCall", "fileChange"].includes(event.params.item.type)) {
        console.log(event.params.item.type, event.params.item.status);
        assert.equal(event.params.item.status, "completed");
      }
      if (event.method === "turn/completed") {
        assert.equal(event.params.turn.id, result.turn.id);
        assert.equal(event.params.turn.status, "completed");
        return result.turn.id;
      }
    }
  }
  const catalog = {
    type: "function_call",
    namespace: "mcp__zhiyuan_notes",
    name: "zhiyuan_catalog",
    arguments: JSON.stringify({ task: key })
  };
  const patch = (body) => ({
    type: "function_call",
    name: "exec_command",
    arguments: JSON.stringify({ cmd: "apply_patch <<'PATCH'\n*** Begin Patch\n" + body + "\n*** End Patch\nPATCH" })
  });
  const history = () => js("window.api.collaboration.history().then(r=>r.value.items)");
  await turn("这个项目的默认模式在哪里设置？");
  assert.equal((await history()).length, 0);
  pauseAfterPatches = true;
  const boundary = await turn(handoff, [
    catalog,
    catalog,
    patch("*** Update File: main.ts\n@@\n-const mode = 1;\n+const mode = 2;\n*** Add File: child.ts\n+export {};")
  ]);
  assert.equal(readFileSync(file, "utf8"), "const mode = 2;\n");
  await has("[data-tracking=complete]");
  const rows = await history();
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((r) => r.groupId)).size, 1);
  assert.ok(rows.every((r) => r.origin === "codex"));
  await turn("检查一下本地样例文件。", [patch("*** Update File: private.ts\n@@\n-local\n+unrelated")]);
  const after = await history();
  assert.equal(after.length, 2);
  await has("[data-history-task]");
  await menus.open("[data-history-task]");
  await menus.choose("[data-menu-chat]");
  await has("[data-chat-status=available]");
  const text = await js(el("[data-chat-messages]") + ".textContent");
  assert.ok(
    text.includes("这个项目的默认模式在哪里设置？") && !text.includes("检查一下本地样例文件。") && !text.includes(key)
  );
  assert.ok(text.includes("调整项目配置并验证默认值") && !text.includes("zhiyuan_catalog"));
  await shot("project-chat");
  await click("[data-chat-star]");
  await has("[data-chat-star][aria-pressed=true]");
  const before = sequence;
  await click("[data-chat-fork]:enabled");
  await check(() => opened, "fork URL");
  assert.notEqual(opened, thread.id);
  const branch = await call("thread/turns/list", { threadId: opened, itemsView: "full" });
  assert.equal(branch.data.length, 2);
  assert.equal(branch.data[0].id, boundary);
  assert.equal(sequence, before);
  console.log("Confirmed two-turn native fork and no inference during archiving or branching");
  const task2 = await turn("修正第二处问题", [
    catalog,
    patch(
      "*** Update File: child.ts\n@@\n-export {};\n+export const child = true;\n*** Update File: main.ts\n@@\n-const mode = 2;\n+const mode = 3;"
    )
  ]);
  assert.notEqual(task2, boundary);
  await check(async () => new Set((await history()).map((r) => r.groupId)).size === 2, "second task");
  const updated = (await history()).filter((r) => r.groupId !== rows[0].groupId);
  assert.equal(updated.length, 2);
  assert.ok(updated.every((r) => r.goal === "修正第二处问题"));
  assert.equal(await js("window.api.collaboration.history(undefined,'修正第二处').then(r=>r.value.items.length)"), 2);
  await click("[data-chat-tab=true]");
  await has("[data-snapshot-row]");
  await check(
    async () => await js("document.querySelectorAll('[data-snapshot-row]').length===2"),
    "two local snapshots"
  );
  await has("[data-chat-messages]");
  const previousSnapshot = await js(el("[data-snapshot-row][aria-current=true]") + ".innerText");
  await menus.open("[data-snapshot-row][aria-current=false]");
  await menus.choose("[data-menu-star]");
  assert.equal(await js(el("[data-snapshot-row][aria-current=true]") + ".innerText"), previousSnapshot);
  await menus.open("[data-snapshot-row][aria-current=false]");
  await menus.dismiss();
  await has("[data-chat-tab=true][aria-pressed=true]");
  await click("[data-chat-tab=false]");
  await click("[data-history-task]");
  const revisionId = updated.find((r) => r.file === "main.ts").id;
  await click("[data-revision='" + revisionId + "']");
  await has("[data-history-detail='" + revisionId + "'] [data-restore-before]");
  await js('window.api.theme.set("light")');
  await shot("project-diff");
  await menus.open("[data-revision][aria-current=true]");
  await menus.choose("[data-menu-revision=before]");
  await click("[data-confirm-restore]");
  await check(() => readFileSync(file, "utf8") === "const mode = 2;\n", "restore in worktree");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("diff", "--cached"), "");
  await call("thread/archive", { threadId: thread.id });
  await click("[data-history-task='" + rows[0].groupId + "']");
  await click("[data-turn-conversation]");
  await has("[data-chat-status=archived]");
  assert.match(opened, /^[a-f0-9-]{36}$/);
  assert.notEqual(opened, thread.id);
  await call("thread/delete", { threadId: opened });
  await call("thread/delete", { threadId: thread.id });
  await click("[data-chat-view] [data-item-more]");
  await menus.choose("[data-chat-refresh]");
  await has("[data-chat-status=unknown]");
  await click("[data-chat-snapshot]");
  await has("[data-chat-confirm]");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))");
  await has("[data-chat-snapshot]");
  await click("[data-chat-snapshot]");
  opened = "";
  const prior = sequence;
  await click("[data-chat-confirm]");
  await check(() => opened, "snapshot URL");
  assert.notEqual(opened, thread.id);
  assert.equal(sequence, prior);
  assert.equal(readFileSync(file, "utf8"), "const mode = 2;\n");
  assert.ok(existsSync(path.join(workspace, ".zhiyuan", "tasks")));
  await call("thread/resume", { threadId: opened, excludeTurns: true });
  await turn("verify local context", [], opened);
  assert.ok(receivedContext.includes("这个项目的默认模式在哪里设置？"), "Saved context reaches the next turn");
  assert.ok(
    !receivedContext.includes("检查一下本地样例文件。") && !receivedContext.includes(key),
    "No subsequent turn or task key included"
  );
  console.log("Verified snapshot context in a separate client after deleting the source");
  await click("[data-chat-view] [data-item-more]");
  await menus.choose("[data-chat-forget]");
  await click("[data-chat-confirm]");
  await has("[data-chat-status=unknown]");
  await check(() => js("!" + el("[data-chat-snapshot]")), "deletion of local text");
  await js('localStorage.setItem("language-storage",JSON.stringify({state:{language:"en"},version:0}))');
  const reloaded = once(web, "did-finish-load");
  web.reload();
  await reloaded;
  await click("[data-collaboration-toggle]");
  await click("[data-history-task='" + updated[0].groupId + "']");
  await click("[data-turn-conversation]");
  await has("[data-chat-status=unknown]");
  await has("[data-chat-snapshot]");
  assert.equal(await js(el("[data-chat-snapshot]") + ".textContent"), "Use snapshot");
  assert.ok(
    await js(
      "[...document.querySelectorAll('[data-chat-view],[data-chat-messages],[data-workspace-mode=history]')].every(x=>x.scrollWidth<=x.clientWidth+1)"
    )
  );
  await shot("project-en");
  assert.ok(
    await js(`(()=>{
    const search = document.querySelector("[data-titlebar] input");
    const hint = document.querySelector("[data-titlebar] kbd");
    return hint.checkVisibility() && search.getBoundingClientRect().right <= hint.getBoundingClientRect().left;
  })()`),
    "English hint and shortcut occupy separate space"
  );
  const search = el("[data-task-list] input[type=search]");
  const filter = (value) =>
    js(`(input=>{
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", {bubbles:true}));
  })(${search})`);
  const clearByEscape = () =>
    js(search + ".dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
  await filter("____no_task____");
  await has("[data-review-empty]");
  await has("[data-clear-history-search]");
  await clearByEscape();
  await has("[data-history-task]");
  assert.ok(await js(search + ".value === '' && document.activeElement === " + search));
  await click("[data-chat-tab=true]");
  await has("[data-snapshot-row]");
  await filter("____no_chat____");
  await has("[data-review-empty]");
  await click("[data-clear-history-search]");
  await has("[data-snapshot-row]");
  await has("[data-chat-tab=true][aria-pressed=true]");
  assert.equal(await js(search + ".value"), "");
  await click("[data-chat-tab=false]");
  await filter("修正第二处");
  await check(
    () =>
      js(
        "document.querySelectorAll('[data-history-task]').length===1 && !!" +
          el("[data-history-task='" + updated[0].groupId + "']")
      ),
    "filter to a single task"
  );
  await click("[data-history-task]");
  await has("[data-revision][aria-current=true]");
  await js(
    el("[data-revision][aria-current=true]") +
      ".dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}))"
  );
  await has("[data-revision]:last-child[aria-current=true]");
  await click("[data-chat-tab=true]");
  await has("[data-remember-chat]");
  await click("[data-remember-chat]");
  await has("[data-memory-title]");
  assert.ok(await js(el("[data-memory-text]") + ".value.length>0"));
  await js(
    "(()=>{const n=" +
      el("[data-memory-title]") +
      "; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'Archive lesson'); n.dispatchEvent(new Event('input',{bubbles:true}))})()"
  );
  await click("[data-confirm-source]");
  await click("[data-save-memory]:enabled");
  await has("[data-memory-detail]");
  assert.ok(await js(el("[data-memory-detail]") + ".textContent.includes('Archive lesson')"));
  await click("[data-memory-origin]");
  await has("[data-chat-view]");
  console.log("Saved a private archive excerpt as an approved memory and returned to the source.");
  console.log(
    "Verified task separation, project restore, archived original, missing original and explicit snapshot continuation"
  );
}
function finish(error) {
  if (error)
    console.error(
      String(error.stack ?? error)
        .replace(/[0-9a-f]{48}/g, "<key>")
        .slice(0, 710)
    );
  server.close();
  proc?.kill();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  app.exit(error ? 1 : 0);
}
setTimeout(() => finish(new Error("Timeout")), 80000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_, win) => {
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setOpacity(0);
  win.setSize(1000, 650);
  win.webContents.once("did-finish-load", () => exercise(win).then(() => finish(), finish));
});
await import("../apps/desktop/out/main/index.js");
