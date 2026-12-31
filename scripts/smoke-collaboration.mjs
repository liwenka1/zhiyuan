// Run only against generated notes and an isolated Electron profile. Live model use is opt-in.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard, shell } from "electron";
import fs, {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  renameSync
} from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { once } from "node:events";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { tmpdir, homedir } from "node:os";
import { createInterface } from "node:readline";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const run = promisify(execFile);
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "zhiyuan-collab-")));
const clientEnvironment = { ...process.env };
process.env.HOME = root;
process.env.USERPROFILE = root;
process.env.CODEX_HOME = path.join(root, ".codex");
assert.equal(homedir(), root);
const live = process.env.ZHIYUAN_CODEX_LIVE === "1";
const liveSelection = process.env.ZHIYUAN_CODEX_LIVE === "selection";
const adapter = fileURLToPath(new URL("../skills/zhiyuan-notes/scripts/zhiyuan.mjs", import.meta.url));
const workspace = path.join(root, "workspace");
const folder = path.join(workspace, "调研");
const start = path.join(workspace, "随记.md");
const note = path.join(folder, "主张.md");
const draft = path.join(folder, "提纲.md");
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
mkdirSync(folder, { recursive: true });
mkdirSync(path.join(folder, "访谈"));
mkdirSync(path.join(root, "client"));
writeFileSync(start, "# 随记\n\n暂缓开发。其他私密记录只属于本人。");
const original = "# 方向\n\n先观察两天。\n\n保留原始资料。\n\n[访谈](访谈/一.markdown)\n";
writeFileSync(note, original);
writeFileSync(path.join(folder, "个人.md"), "# 私密资料");
writeFileSync(
  path.join(folder, "访谈", "一.markdown"),
  "<!-- web-title: 访谈 -->\n<!-- web-url: https://example.org/test -->\n# 用户访谈\n\n受访者更需要整理本地笔记。"
);
writeFileSync(path.join(folder, "其他.txt"), "非笔记不能出现");
let handoff = "";
clipboard.writeText = (value) => {
  handoff = value;
};
shell.trashItem = async (file) => {
  assert.ok(file === draft || file === path.join(workspace, "节选副本.md"));
  renameSync(file, path.join(root, "trashed-" + path.basename(file)));
};
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.ZHIYUAN_SMOKE_TEST;
process.argv = [process.execPath, fileURLToPath(import.meta.url), start];
app.on("quit", () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
async function wait(test, label) {
  for (let n = 0; n < 160; n++) {
    if (await test()) return;
    await delay(50);
  }
  throw new Error("Timed out waiting for " + label);
}
async function client(task, method, args = {}) {
  const { stdout } = await run(process.execPath, [adapter, method, task, JSON.stringify(args)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
  });
  return JSON.parse(stdout).result;
}
// Exercise the actual Codex client without logging in or starting a model turn.
// It must discover the installed skill and use the MCP config written by the UI.
async function checkCodex(task, replyText) {
  const cwd = path.join(root, "client");
  const proc = spawn("codex", ["app-server", "--listen", "stdio://"], {
    cwd,
    env: { ...process.env, HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") },
    stdio: ["pipe", "pipe", "ignore"]
  });
  await once(proc, "spawn");
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const timeout = setTimeout(() => proc.kill(), 20000);
  let sequence = 0;
  const send = (msg) => proc.stdin.write(JSON.stringify(msg) + "\n");
  async function request(method, params) {
    const id = ++sequence;
    send({ method, params, id });
    while (true) {
      const line = await lines.next();
      if (line.done) throw new Error("Codex closed during " + method);
      const response = JSON.parse(line.value);
      if (response.id !== id) continue;
      if (response.error) throw new Error("Codex failed " + method + " (" + response.error.code + ")");
      return response.result;
    }
  }
  try {
    await request("initialize", {
      clientInfo: { name: "zhiyuan-smoke", version: "1.0.0" },
      capabilities: { experimentalApi: true }
    });
    send({ method: "initialized", params: {} });
    const skills = await request("skills/list", { cwds: [cwd], forceReload: true });
    const matches = skills.data
      .flatMap((item) => item.skills)
      .filter((s) => s.name === "zhiyuan-notes" && s.enabled !== false);
    assert.equal(matches.length, 1);
    assert.equal(realpathSync(matches[0].path), path.join(root, ".agents", "skills", "zhiyuan-notes", "SKILL.md"));
    const { thread } = await request("thread/start", {
      ephemeral: true,
      cwd,
      sandbox: "read-only",
      approvalPolicy: "never"
    });
    const server = "zhiyuan_notes";
    const servers = await request("mcpServerStatus/list", { threadId: thread.id, serverName: server });
    const tools = servers.data.find((s) => s.name === server).tools;
    assert.equal(Object.keys(tools).length, 16);
    const call = (key) =>
      request("mcpServer/tool/call", {
        threadId: thread.id,
        server,
        tool: "zhiyuan_catalog",
        arguments: { task: key }
      });
    const result = await call(task);
    assert.ok(!result.isError);
    const catalog = JSON.parse(result.content[0].text);
    assert.equal(catalog.count, 2);
    assert.ok(!catalog.items.some((item) => item.file.endsWith("个人.md")));
    assert.equal((await call("0".repeat(48))).isError, true);
    if (replyText) {
      const delivered = await request("mcpServer/tool/call", {
        threadId: thread.id,
        server,
        tool: "zhiyuan_reply",
        arguments: { task, text: replyText }
      });
      assert.ok(!delivered.isError);
      assert.equal(JSON.parse(delivered.content[0].text).state, "received");
      console.log("A Codex MCP tool call returned a text result to the desktop task.");
    }
    console.log("Codex discovered the installed skill and all tools. Checked scoped access and invalid key rejection.");
  } finally {
    clearTimeout(timeout);
    proc.stdin.end();
    proc.kill();
  }
}
async function protocol(task) {
  const proc = spawn(process.execPath, [adapter, "mcp"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  let replies = "";
  proc.stdout.on("data", (chunk) => (replies += chunk));
  const done = new Promise((resolve) => proc.once("close", resolve));
  const send = (id, method, params) => proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  send(1, "initialize", { protocolVersion: "2025-06-18" });
  send(undefined, "notifications/initialized", {});
  send(2, "tools/list", {});
  send(3, "tools/call", { name: "zhiyuan_catalog", arguments: { task } });
  send(4, "tools/call", { name: "zhiyuan_accept", arguments: { task, id: 1 } });
  proc.stdin.end();
  assert.equal(await done, 0);
  const results = replies
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).result);
  assert.equal(results[0].protocolVersion, "2025-06-18");
  assert.equal(results[1].tools.length, 16);
  assert.equal(JSON.parse(results[2].content[0].text).count, 2);
  assert.equal(results[3].isError, true);
}
async function liveClient(prompt) {
  // Only dummy notes. Do not log task keys or model payloads.
  const proc = spawn("codex", ["exec", "--skip-git-repo-check", "--ephemeral", "--json", "-s", "read-only", "-"], {
    cwd: path.join(root, "client"),
    env: clientEnvironment,
    timeout: 175000
  });
  let log = "";
  proc.stdout.on("data", (chunk) => (log += chunk));
  proc.stderr.resume();
  proc.stdin.end(prompt);
  const [code] = await new Promise((resolve, reject) => {
    proc.once("error", reject);
    proc.once("close", (...args) => resolve(args));
  });
  const events = log
    .trim()
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  const calls = events
    .filter((e) => e.type === "item.completed" && e.item?.type === "mcp_tool_call")
    .map((e) => e.item.tool);
  console.log("Codex process", code, "tools", calls.join(", "));
  if (!calls.length) console.log("Client summary", events.map((e) => e.item?.type ?? e.type).slice(-12));
  assert.equal(code, 0);
  assert.ok(calls.some((t) => t.endsWith("zhiyuan_read")));
  assert.ok(calls.some((t) => t.endsWith(liveSelection ? "zhiyuan_edit" : "zhiyuan_draft")));
}
async function exercise(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  web.setBackgroundThrottling(false);
  const js = (expression) => web.executeJavaScript(expression);
  const find = (selector) => "document.querySelector(" + JSON.stringify(selector) + ")";
  const has = (selector) => wait(() => js("!!" + find(selector)), selector);
  const click = async (selector) => {
    await has(selector);
    await js(find(selector) + ".click()");
  };
  const shot = async (name) => {
    if (!process.env.ZHIYUAN_SHOTS) return;
    await delay(350);
    const image = await web.capturePage();
    writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), image.toPNG());
  };
  const setGoal = async (goal) => {
    await js(
      "(el=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el," +
        JSON.stringify(goal) +
        ");el.dispatchEvent(new Event('input',{bubbles:true}))})(" +
        find("[data-note-goal]") +
        ")"
    );
  };
  const create = async () => {
    handoff = "";
    await click("[data-start-task]");
    await wait(() => handoff.includes("zhiyuan-notes"), "copied task");
    await has("[data-copy-task]");
    return handoff.match(/[0-9a-f]{48}/)[0];
  };
  const stop = async () => {
    await click("[data-stop-task]");
    await click("[data-confirm-stop]");
    await has("[data-workspace-mode=history] [data-new-task]:enabled");
    await click("[data-files-toggle]");
    await has("[data-workspace-mode=files]");
  };
  const selectResult = async (id) => {
    const first = await js(
      "window.api.collaboration.inbox().then(({value})=>value.sessions[0].proposals.find(p=>p.file===value.sessions[0].proposals.find(x=>x.id===" +
        id +
        ").file).id)"
    );
    await click("[data-proposal='" + first + "']");
    await has("[data-result='" + id + "']");
  };
  const decide = async (id, decision, state) => {
    await selectResult(id);
    await click("[data-result='" + id + "'] [data-decision=" + decision + "]");
    await wait(
      () =>
        js(
          "window.api.collaboration.inbox().then(({value})=>value.sessions[0].proposals.some(p=>p.id===" +
            id +
            " && p.state==='" +
            state +
            "'))"
        ),
      decision + " result"
    );
    await wait(() => js("!document.querySelector('[data-stop-task]:disabled')"), "file operation released");
  };
  await has(".cm-content");
  await delay(260);
  await click("[data-settings-toggle]");
  const connectionTab = "[data-settings-page] [role=tab]:nth-child(5)";
  await click(connectionTab);
  await has("[data-connection=missing]");
  await shot("connection-new");
  await click("[data-connect]");
  await has("[data-connection=connected]");
  await shot("connection");
  await click("[data-test-connection]");
  await wait(
    () =>
      js(
        '!!document.querySelector("[data-connection-message=verified]")&&!document.querySelector("[data-test-connection]").disabled'
      ),
    "adapter self-check"
  );
  const installed = path.join(root, ".agents", "skills", "zhiyuan-notes", "SKILL.md");
  const config = path.join(root, ".codex", "config.toml");
  assert.ok(readFileSync(config, "utf8").includes("ELECTRON_RUN_AS_NODE"));
  assert.ok(existsSync(installed));
  rmSync(installed);
  await click("[data-test-connection]");
  await wait(() => existsSync(installed), "automatic replacement of a missing skill");
  await has("[data-test-connection]:enabled");
  assert.equal(await js("!!document.querySelector('[data-repair]')"), false);

  // Simulate one failed publish in the isolated profile. Repeated status reads
  // must keep the failure visible until the user explicitly retries.
  rmSync(installed);
  const rename = fs.renameSync;
  let failures = 0;
  fs.renameSync = (from, to) => {
    if (to === path.dirname(installed) && String(from).endsWith(".pending")) {
      failures++;
      throw new Error("Simulated skill installation failure");
    }
    return rename(from, to);
  };
  try {
    await js('window.dispatchEvent(new Event("focus"))');
    await has("[data-connection=repair] [data-repair]");
    assert.equal(await js('window.api.collaboration.connection("status").then(r=>r.value.state)'), "repair");
    assert.equal(failures, 1);
    assert.ok(!existsSync(installed));
    await shot("connection-retry");
  } finally {
    fs.renameSync = rename;
  }
  await js('window.dispatchEvent(new Event("focus"))');
  assert.equal(await js('window.api.collaboration.connection("status").then(r=>r.value.state)'), "repair");
  await has("[data-connection=repair]");
  await click("[data-repair]");
  await has("[data-connection=connected]");
  assert.ok(existsSync(installed));
  await click("[data-disconnect]");
  await click("[data-confirm-disconnect]");
  await has("[data-connection=available]");
  assert.ok(!existsSync(installed));
  assert.equal(readFileSync(config, "utf8"), "");
  await click("[data-settings-page] [data-workspace-toolbar] button:last-child:not([role=tab])");
  await wait(() => js("!" + find("[data-settings-page]")), "settings closed");
  await has('[data-folder-id="调研"]');
  await js(
    find('[data-folder-id="调研"]') +
      '.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:80,clientY:120,button:2}))'
  );
  await click("[data-collaborate-folder]");
  await has("[data-connection=available]");
  await shot("connection-inline");
  await click("[data-connect]");
  console.log("Checked missing tools, automatic update, failed update, manual retry, disconnect and first use.");
  await has("[data-scope=folder]:checked");
  const goalInView = () =>
    js(`(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const body = rect("[data-collaboration-options]");
    const goal = rect("[data-note-goal]");
    return goal.top >= body.top - 1 && goal.bottom <= body.bottom+1 &&
      rect("[data-start-task]").bottom < window.innerHeight;
  })()`);
  await wait(goalInView, "initial request visible without scrolling in a narrow window");
  await click("[data-check-scope]");
  await click('[data-shared-note="调研/个人.md"]');
  await shot("notes");
  await click("[data-check-scope]");
  if (live) {
    const goal =
      "这是隔离笔记的集成测试。请使用已安装的纸鸢 MCP 工具查目录、搜索笔记、读取两份材料、核对链接；据此提交一篇名为调研结论.md 的短文草稿，引用两份原文（正文要有两条相对链接，提交的 sources 也要包含这两份资料的真实行引用），并提议把主张笔记中的先观察两天。改为先试用两天。最后核对审阅状态。不要执行终端命令或其他工具。";
    await setGoal(goal);
  }
  assert.match(await js(find("[data-scope-summary]") + ".textContent"), /2 篇/);
  await shot("scope");
  const task = await create();
  const direct = async (scope) => {
    const result = await js("window.api.collaboration.start(" + JSON.stringify(scope) + ")");
    assert.ok(result.ok);
    return result.value.task;
  };
  const endDirect = (key) => js("window.api.collaboration.stop(" + JSON.stringify(key) + ")");
  const folderScope = { scope: "folder", folder: "调研", ids: ["调研/主张.md", "调研/访谈/一.markdown"] };
  let cliTask = live ? await direct(folderScope) : task;
  const call = (method, args) => client(cliTask, method, args);
  const catalog = await call("catalog");
  assert.equal(catalog.count, 2);
  const main = catalog.items.find((row) => row.file === "调研/主张.md");
  const interview = catalog.items.find((row) => row.source.kind === "web");
  assert.ok(main && interview);
  assert.equal((await call("search", { query: "私密" })).items.length, 0);
  assert.equal((await call("inspect", { ref: main.ref })).links[0].target, interview.ref);
  assert.equal((await call("read", { ref: interview.ref, line: 5 })).text, "受访者更需要整理本地笔记。");
  const handshake = await direct(folderScope);
  await protocol(handshake);
  await assert.rejects(() => client(handshake, "catalog"));
  await endDirect(handshake);
  if (process.env.ZHIYUAN_CODEX_CHECK === "1") {
    const approval = await direct(folderScope);
    await checkCodex(approval, "保留原始资料。");
    await endDirect(approval);
  }
  console.log("Passed scoped folder, clipboard, nested Markdown, sources, CLI and MCP handshake.");
  if (live) {
    await liveClient(handoff);
    const result = await js("window.api.collaboration.inbox().then(r=>r.value.sessions[0])");
    assert.ok(result.proposals.every((p) => p.state === "pending"));
    const article = result.proposals.find((p) => p.file === "调研/调研结论.md");
    const edit = result.proposals.find((p) => p.file === "调研/主张.md");
    assert.ok(article && edit);
    await selectResult(article.id);
    await has("[data-review-sources] summary");
    const receipt = await js(
      "window.api.collaboration.inbox().then(({value})=>value.sessions[0].proposals.map(s=>({id:s.id, sources:s.citations.map(c=>c.file)})))"
    );
    assert.equal(new Set(receipt.find((p) => p.id === article.id).sources).size, 2);
    await shot("live");
    assert.equal(readFileSync(note, "utf8"), original);
    assert.ok(!existsSync(path.join(folder, "调研结论.md")));
    await decide(article.id, "accept", "accepted");
    await decide(edit.id, "accept", "accepted");
    assert.ok(readFileSync(note, "utf8").includes("先试用两天。"));
    await endDirect(cliTask);
    cliTask = await direct({ ...folderScope, ids: [...folderScope.ids, article.file] });
    const row = (await call("catalog")).items.find((r) => r.file === article.file);
    const links = (await call("inspect", { ref: row.ref })).links;
    assert.equal(new Set(links.map((l) => l.target)).size, 2);
    assert.ok(links.every((l) => l.target));
    assert.equal((await call("search", { query: "先试用" })).items.length >= 1, true);
    await decide(edit.id, "undo", "undone");
    assert.equal(readFileSync(note, "utf8"), original);
    await stop();
    await endDirect(cliTask);
    console.log("Live Codex draft, edit, citations, approval, reread, verified links and undo passed.");
    return;
  }
  const sources = [{ ref: interview.ref, version: 1, line: 5 }];
  const edit = (original, text) =>
    call("edit", { ref: main.ref, version: 1, original, text, reason: "明确试用方式", sources });
  await call("draft", {
    name: "提纲.md",
    text: "# 资料目录\n\n- [方向](主张.md)\n- [用户访谈](访谈/一.markdown)",
    reason: "按主题归集材料，保留原始出处。",
    sources
  });
  await edit("先观察两天。", "先试用两天。");
  await selectResult(2);
  await click('[data-comparison] .cm-merge-revert button[data-chunk="0"]');
  await has("[data-reset-changes]");
  await click("[data-git-toggle]");
  await has("[data-git-state=uninitialized]");
  await click("[data-collaboration-toggle]");
  await has("[data-result='2'] [data-reset-changes]");
  await edit("保留原始资料。", "保留笔记原文。");
  await has("[data-refresh-suggestions]");
  assert.ok(!(await js("!!document.querySelector('[data-result] [data-decision=accept]')")));
  await click("[data-refresh-suggestions]");
  await has("[data-result='2'] [data-decision=accept]");
  await selectResult(1);
  await call("draft", { name: "备选方向.md", text: "# 备选方向", reason: "备选方案" });
  assert.ok(!existsSync(draft));
  assert.equal(readFileSync(note, "utf8"), original);
  await has("[data-proposal='4']");
  const newWindow = once(app, "browser-window-created");
  assert.equal((await js("window.api.window.newWindow()")).ok, true);
  const [, other] = await newWindow;
  other.setFocusable(false);
  other.setIgnoreMouseEvents(true);
  other.setOpacity(0);
  other.webContents.setBackgroundThrottling(false);
  if (other.webContents.isLoading()) await once(other.webContents, "did-finish-load");
  const foreign = (code) => other.webContents.executeJavaScript(code);
  await wait(() => foreign("!!window.api?.collaboration"), "second window");
  assert.equal(await foreign("window.api.collaboration.inbox().then(r=>r.value.sessions.length)"), 0);
  const unauthorized = await foreign(
    "window.api.collaboration.decide(" + JSON.stringify({ task, id: 1, decision: "accept" }) + ")"
  );
  assert.equal(unauthorized.ok, false);
  assert.ok(!existsSync(draft));
  console.log("Second window cannot inspect or accept another window's proposals.");
  await click("[data-review-sources] summary");
  await shot("review");
  await selectResult(2);
  await has("[data-comparison] .cm-mergeView");
  assert.equal(await js('document.querySelectorAll("[data-review-list] [data-proposal]").length'), 3);
  assert.equal(await js('document.querySelectorAll("[role=dialog] [data-comparison]").length'), 0);
  await shot("changes");
  await decide(1, "accept", "accepted");
  assert.ok(existsSync(draft));
  await decide(4, "reject", "rejected");
  await decide(2, "accept", "accepted");
  assert.equal((await call("status")).proposals[2].state, "accepted");
  assert.equal((await call("search", { query: "试用" })).items.length, 1);
  const result = await call("catalog");
  const created = result.items.find((r) => r.file === "调研/提纲.md");
  assert.equal((await call("inspect", { ref: created.ref })).links.length, 2);
  await decide(2, "undo", "undone");
  assert.equal((await call("status")).proposals[2].state, "undone");
  await decide(1, "undo", "undone");
  assert.equal(readFileSync(note, "utf8"), original);
  assert.ok(!existsSync(draft));
  const current = (await call("catalog")).items.find((r) => r.ref === main.ref);
  await call("edit", {
    ref: main.ref,
    version: current.version,
    original: "方向",
    text: "待定",
    reason: "验证版本",
    sources
  });
  writeFileSync(note, "用户的新修改");
  await selectResult(5);
  await click("[data-result='5'] [data-decision=accept]");
  await has("[data-workspace-mode=history] [role=alert]");
  assert.equal(readFileSync(note, "utf8"), "用户的新修改");
  await stop();
  await assert.rejects(() => call("status"));
  await click("[data-file-more-trigger]");
  await click("[data-compose-current]");
  await has("[data-scope=note]:checked");
  const revoked = await create();
  assert.equal((await client(revoked, "catalog")).count, 1);
  assert.equal(await foreign('window.api.collaboration.connection("disconnect").then(r=>r.value.state)'), "available");
  await assert.rejects(() => client(revoked, "status"));
  await has("[data-workspace-mode=history] [data-new-task]");
  await click("[data-files-toggle]");
  assert.equal(readFileSync(note, "utf8"), "用户的新修改");
  other.destroy();
  await click("[data-file-more-trigger]");
  await click("[data-compose-current]");
  await has("[data-connection=available]");
  await click("[data-connect]");
  await has("[data-scope=note]:checked");
  console.log("Disconnecting in another window revoked the live task, preserved saved files and allowed reconnection.");
  const next = await create();
  assert.equal((await client(next, "catalog")).count, 1);
  assert.equal((await js("window.api.workspace.beginSwitch(null)")).ok, true);
  await assert.rejects(() => client(next, "status"));
  await wait(() => js("!" + find("[data-stop-task]")), "workspace switch revocation");
  await click("[data-files-toggle]");
  console.log("Workspace change immediately revoked the previous task.");
  const editor = 'document.querySelector("[data-active-note] .cm-content").cmTile.root.view';
  await js("(" + editor + ").dispatch({selection:{anchor:6,head:10}})");
  await click("[data-file-more-trigger]");
  await click("[data-compose-current]");
  await has("[data-scope=selection]:checked");
  await wait(goalInView, "request visible with a selection and all other scopes");
  await has("[data-selection-preview]");
  await click("[data-selection-preview] summary");
  assert.equal(await js("((e)=>e.scrollWidth<=e.clientWidth)(" + find("[data-collaboration-options]") + ")"), true);
  await click("[data-selection-preview] summary");
  await click("[data-check-scope]");
  await click('[data-shared-note="调研/访谈/一.markdown"]');
  await shot("selection");
  const excerpt = await create();
  const reader = liveSelection
    ? await direct({
        scope: "selection",
        folder: "",
        ids: ["随记.md"],
        selection: { from: 6, text: readFileSync(start, "utf8").slice(6, 10) },
        references: ["调研/访谈/一.markdown"]
      })
    : excerpt;
  const selectedCatalog = await client(reader, "catalog");
  assert.equal(selectedCatalog.count, 2);
  assert.equal(selectedCatalog.activeFile, "随记.md");
  const evidence = selectedCatalog.items.find((item) => item.readOnly);
  assert.equal(evidence.file, "调研/访谈/一.markdown");
  assert.equal((await client(reader, "read", { ref: evidence.ref, line: 5 })).text, "受访者更需要整理本地笔记。");
  await assert.rejects(() =>
    client(reader, "edit", {
      ref: evidence.ref,
      version: 1,
      original: "用户访谈",
      text: "越权改写",
      reason: "验证只读权限",
      sources: []
    })
  );
  const selected = (await client(reader, "read", { ref: "n1" })).text;
  assert.equal(selected, readFileSync(start, "utf8").slice(6, 10));
  assert.equal((await client(reader, "search", { query: "私密" })).items.length, 0);
  if (liveSelection) {
    await liveClient(
      handoff.split("\n")[0] +
        "\n这是一次隔离笔记的选区协作验收。请用纸鸢 MCP 工具核对当前选区和只读参考资料，用一条修改建议将选区原文替换为“先做访谈”这四个字，不加标点。引用参考笔记里的受访者需求作为出处。不要创建新稿或使用其他工具。"
    );
    const result = await js("window.api.collaboration.inbox().then(r=>r.value.sessions[0].proposals)");
    assert.equal(result.length, 1);
    assert.equal(result[0].file, selectedCatalog.activeFile);
    assert.ok(result[0].citations.some((c) => c.file === evidence.file && c.line === 5));
    await click("[data-review-sources] summary");
    await shot("edit");
  } else
    await client(excerpt, "edit", {
      ref: "n1",
      version: 1,
      original: selected,
      text: "先做访谈",
      reason: "选区测试",
      sources: [{ ref: evidence.ref, version: evidence.version, line: 5 }]
    });
  await decide(1, "accept", "accepted");
  assert.equal(readFileSync(start, "utf8"), "# 随记\n\n先做访谈。其他私密记录只属于本人。");
  await wait(() => js(editor + '.state.doc.toString().includes("先做访谈")'), "editor refresh");
  await decide(1, "undo", "undone");
  await wait(() => js(editor + '.state.doc.toString().includes("暂缓开发")'), "editor undo");
  if (liveSelection) {
    await endDirect(reader);
    await stop();
    console.log("Live scoped revision, sources, acceptance and undo passed.");
    return;
  }
  const separator =
    "\n\n" +
    [
      "## 资料整理",
      "几位受访者都会在写作时打开多篇笔记。摘录一段话很容易，过一段时间再去找这段话的原始出处，却要翻遍好几个文件夹。",
      "一位编辑的做法是把采访记录和写作提纲放在一起。每写完一节，她就回到记录里，核对一次引用。",
      "## 需要验证的问题",
      "如果能从稿件回到对应的原文段落，核对时间会缩短多少？下一次访谈可以请作者带一篇最近完成的稿件，观察他们查找来源的过程。"
    ].join("\n\n") +
    "\n\n";
  // Keep enough wrapped text between hunks to require several screens of scrolling.
  const baseline = ["# 访谈纪要\n\n先读材料，整理手稿。", "沿河集合。", "遇到小雨就暂停。", "下周继续走访。"].join(
    separator.repeat(3)
  );
  const written = baseline
    .replace("整理手稿", "核对来源")
    .replace("沿河集合。", "在旧码头的长椅旁集合。\n\n如果找不到路，可以从停车场沿着缓坡一路走到桥下。")
    .replace("遇到小雨就暂停。", "小雨时转移到连廊。")
    .replace("下周", "下月");
  const fresh = path.join(workspace, "访谈纪要.md");
  const clone = path.join(workspace, "节选副本.md");
  const source = (await client(excerpt, "catalog")).items.find((row) => row.ref === "n1");
  await client(excerpt, "create", { name: "节选副本.md", ref: source.ref, version: source.version });
  assert.equal(readFileSync(clone, "utf8"), selected);
  await client(excerpt, "create", { name: "访谈纪要.md", text: baseline });
  await assert.rejects(() => client(excerpt, "create", { name: "访谈纪要.md", text: "不应覆盖" }));
  await client(excerpt, "reply", { text: "保留原始资料。" });
  await selectResult(4);
  await has("[data-single-result]");
  assert.ok(await js(find("[data-single-result]") + '.textContent.includes("保留原始资料")'));
  const archive = () => js("window.api.collaboration.history().then(r=>r.value.items)");
  const creation = (await archive()).find((r) => r.file === "节选副本.md");
  assert.ok(creation.added);
  await stop();
  await assert.rejects(() => client(excerpt, "catalog"));
  await click("[data-collaboration-toggle]");
  await has("[data-workspace-mode=history]");
  await click("[data-new-task]");
  await click("[data-scope=workspace]");
  const description = "整理访谈纪要。\n\n" + "记录时间、地点和下次的计划。".repeat(60) + "\n核对后保留原有结构。";
  const explanation = "核对来源及下次走访时间。\n\n" + "相应更新文中的行程。".repeat(18) + "已核对。";
  await setGoal(description);
  const ticket = await create();
  const catalog2 = await client(ticket, "catalog");
  assert.ok(catalog2.items.every((row) => !row.file.includes(".zhiyuan")));
  const focus = catalog2.items.find((row) => row.file === "访谈纪要.md");
  assert.ok(focus);
  await client(ticket, "edit", {
    ref: focus.ref,
    version: focus.version,
    text: written,
    reason: explanation
  });
  await selectResult(1);
  await has("[data-record-detail]");
  assert.equal(await js(find("[data-record-detail]") + ".textContent"), explanation);
  // The navigation button resumes historical browsing. Opening the live task from
  // the current note should instead reveal the new suggestion.
  const createdTask = "[data-history-task='" + creation.groupId + "']";
  await menus.open(createdTask);
  await has("[data-result='1']");
  await menus.choose("[data-menu-sources]");
  await has("[data-review-sources][open]");
  await click("[data-review-sources] summary");
  await has("[data-history-detail]");
  await click("[data-files-toggle]");
  await click("[data-collaboration-toggle]");
  await has("[data-history-detail]");
  await click("[data-files-toggle]");
  await click("[data-file-more-trigger]");
  await has("[data-note-collaboration]");
  await click("[data-compose-current]");
  await has("[data-scope=note]");
  await js(
    'document.querySelector("[data-collaboration-panel]").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))'
  );
  await wait(() => js("!document.querySelector('[data-collaboration-panel]')"), "cancel second task");
  await click("[data-file-more-trigger]");
  await click("[data-note-collaboration]");
  await has("[data-result='1']");
  await has('[data-comparison] .cm-merge-revert button[data-chunk="0"]');
  await click("[data-next-change]");
  await click('[data-comparison] .cm-merge-revert button[data-chunk="0"]');
  await has("[data-reset-changes]");
  await click("[data-reset-changes]");
  await wait(() => js("!document.querySelector('[data-reset-changes]')"), "reset comparison");
  await decide(1, "accept", "accepted");
  assert.equal(readFileSync(fresh, "utf8"), written);
  const revision = (await archive()).find((r) => r.file === focus.file);
  await stop();
  await click("[data-collaboration-toggle]");
  const activeHistory = (id) => "[data-history-detail='" + id + "']";
  const visit = async (row) => {
    await click("[data-history-task='" + row.groupId + "']");
    await click("[data-revision='" + row.id + "']");
    await has(activeHistory(row.id));
  };
  await visit(revision);
  const restore = async (button, check) => {
    const prior = (await archive())[0].id;
    await click(button);
    await click("[data-confirm-restore]");
    await wait(async () => (await archive())[0].id !== prior, "new recovery task");
    await has(activeHistory((await archive())[0].id));
    assert.ok(check());
  };
  const revertFirst = '[data-history-detail] button[data-chunk="0"]';
  await has(revertFirst);
  assert.equal(await js(find("[data-record-text] p") + ".textContent"), description);
  assert.equal(await js(find("[data-record-detail]") + ".textContent"), explanation);
  await js("window.reviewDiff = document.querySelector('[data-history-detail] .snapshot-diff'); void 0");
  await click("[data-record-toggle]");
  await has("[data-record-toggle][aria-expanded=true]");
  assert.equal(
    await js(`(() => {
    const el = document.querySelector("[data-record-text]");
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1 &&
      document.querySelector("[data-review-list]").clientHeight > el.clientHeight;
  })()`),
    true
  );
  await click("[data-record-toggle]");
  await has("[data-record-toggle][aria-expanded=false]");
  assert.equal(await js("window.reviewDiff.isConnected"), true);
  await shot("history");
  await click("[data-restore-before]");
  await has("[data-confirm-restore]");
  await click("[data-files-toggle]");
  await has("[data-workspace-mode=files]");
  await click("[data-collaboration-toggle]");
  await has(activeHistory(revision.id));
  await has("[data-restore-before]");
  assert.equal(await js("!!document.querySelector('[data-confirm-restore]')"), false);
  await has(revertFirst);
  assert.equal(await js(find("[data-diff-side=before]") + ".textContent"), baseline);
  assert.equal(await js(find("[data-diff-side=after]") + ".textContent"), written);
  const copied = await js(`(()=>{
    const side = document.querySelector("[data-diff-side=after]");
    const selection = window.getSelection();
    selection.selectAllChildren(side);
    const clipboardData = new DataTransfer();
    side.dispatchEvent(new ClipboardEvent("copy", {bubbles:true,cancelable:true,clipboardData}));
    selection.removeAllRanges();
    return clipboardData.getData("text/plain");
  })()`);
  assert.equal(copied, written);
  assert.equal(await js("document.querySelectorAll('[data-history-detail] button[data-chunk]').length"), 4);
  for (const index of [0, 1, 2, 3, 0]) {
    await click("[data-next-change]:enabled");
    await wait(
      () =>
        js(`(()=>{
      const panel = document.querySelector('[data-history-detail] .snapshot-diff');
      const rect = panel.getBoundingClientRect();
      const button = panel.querySelector('button[data-chunk="${index}"]').getBoundingClientRect();
      const sides = panel.querySelectorAll('[data-diff-change="${index}"]');
      return button.top >= rect.top && button.bottom <= rect.bottom && button.width >= 24 &&
        sides.length === 2 && [...sides].every(side => side.hasAttribute('data-highlighted') && Math.abs(side.getBoundingClientRect().top - button.top)<1) &&
        panel.scrollWidth <= panel.clientWidth;
    })()`),
      "both columns and restore control aligned at hunk " + index
    );
    if (index === 2) {
      await click('[data-history-detail] button[data-chunk="2"]');
      await has('[data-history-detail] button[data-chunk="2"][aria-current=true]');
      assert.match(await js(find("[data-restore-description]") + ".textContent"), /3/);
      // Keep the diff and its restore action usable when a tall terminal leaves little vertical space.
      await js(`document.querySelector("[data-history-detail]").parentElement.style.height="222px"`);
      const diffHeight = () => js(find("[data-history-detail] .snapshot-diff") + ".clientHeight");
      const initial = await diffHeight();
      await click("[data-review-sources] summary");
      await has("[data-review-sources][open]");
      assert.equal(await diffHeight(), initial);
      assert.ok(initial >= 48);
      assert.ok(
        await js(`(()=>{
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const pane = rect("[data-history-detail]");
        const diff = rect("[data-history-detail] .snapshot-diff");
        const action = rect("[data-confirm-restore]");
        return action.bottom<=pane.bottom && diff.bottom<=action.top && rect("[data-review-list]").height > 60;
      })()`)
      );
      await js(`document.querySelector("[data-history-detail]").parentElement.style.removeProperty("height")`);
      await shot("history-restore");
      await click("[data-review-sources] summary");
      await click("[data-next-change]");
      await has("[data-restore-before]");
      assert.equal(await js("!!document.querySelector('[data-confirm-restore]')"), false);
      await click('[data-history-detail] button[data-chunk="2"]');
      await has("[data-confirm-restore]");
      await js("window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable:true}))");
      await has("[data-restore-before]");
      assert.equal(await js("!!document.querySelector('[data-chunk][aria-current]')"), false);
    }
  }
  if (process.env.ZHIYUAN_SHOTS) {
    win.setSize(1000, 650);
    await js('window.api.theme.set("light")');
    await shot("history-light");
    assert.ok(await js("document.querySelector('[data-workspace-mode=history]').scrollWidth<=innerWidth"));
  }
  await restore(revertFirst, () => readFileSync(fresh, "utf8") === written.replace("核对来源", "整理手稿"));
  await visit(revision);
  await restore("[data-restore-before]", () => readFileSync(fresh, "utf8") === baseline);
  await visit(revision);
  await restore("[data-restore-after]", () => readFileSync(fresh, "utf8") === written);
  await visit(creation);
  assert.equal(await js("document.querySelectorAll('[data-review-list] [data-change=A]').length"), 2);
  await shot("new-files");
  await restore("[data-restore-before]", () => !existsSync(clone));
  await has("[data-review-list] [data-change=D]");
  await restore("[data-restore-before]", () => readFileSync(clone, "utf8") === selected);
  const objects = path.join(workspace, ".zhiyuan", "objects");
  const originalObjects = fs.readdirSync(objects).sort();
  const unused = path.join(objects, createHash("sha256").update("unused").digest("hex"));
  writeFileSync(unused, gzipSync("unused"));
  fs.utimesSync(unused, new Date(0), new Date(0));
  await click("[data-settings-toggle]");
  await click(connectionTab);
  await has("[data-storage-check]");
  await click("[data-storage-check]");
  await has("[data-storage-clean]");
  await click("[data-storage-clean]");
  await has("[data-storage-confirm]");
  assert.ok(existsSync(unused));
  await click("[data-storage-confirm]");
  await wait(() => !existsSync(unused), "clean unreferenced snapshot");
  assert.deepEqual(fs.readdirSync(objects).sort(), originalObjects);
  await click("[data-settings-page] [data-workspace-toolbar] button:last-child:not([role=tab])");
  await wait(() => js("!" + find("[data-settings-page]")), "storage closed");
  console.log("Cleaned an expired unreferenced snapshot, preserving all active versions.");
  // Damage only one temporary task. The other tasks must remain visible and the mirror is opt-in.
  const manifest = path.join(workspace, ".zhiyuan", "tasks", creation.groupId + ".json");
  const originalMetadata = readFileSync(manifest, "utf8");
  await click("[data-files-toggle]");
  writeFileSync(manifest, "{");
  await click("[data-collaboration-toggle]");
  await has("[data-metadata-issue=history]");
  await has("[data-history-task]");
  await click("[data-restore-metadata]");
  await has("[data-confirm-metadata]");
  assert.equal(readFileSync(manifest, "utf8"), "{");
  await click("[data-confirm-metadata]");
  await wait(() => js("!document.querySelector('[data-metadata-issue]')"), "metadata restored");
  await has(createdTask);
  assert.equal(readFileSync(manifest, "utf8"), originalMetadata);
  assert.equal(readFileSync(clone, "utf8"), selected);
  console.log("Recovered one task in isolation. Note body unchanged.");
  await click("[data-files-toggle]");
  await wait(() => js(editor + '.state.doc.toString().includes("暂缓开发")'), "writer position");
  await click("[data-file-more-trigger]");
  await click("[data-compose-current]");
  await click("[data-scope=note]");
  const beforeReload = await create();
  console.log(
    "Passed returned answer, copy, direct creation, task grouping, two-pane review, hunk restore, whole-file undo, redo and undo creation."
  );
  const reloaded = once(web, "did-finish-load");
  web.reload();
  await wait(async () => {
    try {
      await client(beforeReload, "status");
      return false;
    } catch {
      return true;
    }
  }, "reload revocation");
  // Revocation fires on navigation, before the new page can handle a normal quit.
  await reloaded;
  await has("[data-workspace-mode=files]");
  console.log(
    "Passed review, individual acceptance, rejection, multiple edits, index refresh, undo, disk conflict, revocation and editor menu."
  );
}
function fail(error) {
  console.error(
    String(error.stack ?? error)
      .replace(/[0-9a-f]{48}/g, "<key>")
      .slice(0, 1100)
  );
  app.exit(1);
}
setTimeout(() => fail(new Error("Timed out")), live || liveSelection ? 210000 : 70000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_event, win) => {
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setOpacity(0);
  win.setSize(1000, 620);
  win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
});
await import("../apps/desktop/out/main/index.js");
