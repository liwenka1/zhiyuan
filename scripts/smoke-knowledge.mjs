// Temporary desktop profile and generated sources only. Set ZHIYUAN_LIVE_TEST=1
// to exercise the user's installed Codex with disposable threads.
import { seedConnection } from "./connection-fixture.mjs";
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard } from "electron";
import { createInterface } from "node:readline";
import { renameSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { realpathSync, mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const multiLive = process.env.ZHIYUAN_LIBRARIES_LIVE === "1";
const live = process.env.ZHIYUAN_LIVE_TEST === "1" || multiLive;
const require = createRequire(new URL("../apps/desktop/package.json", import.meta.url));
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "zy-library-")));
const dir = path.join(root, "知识工作区");
mkdirSync(dir);
const file = (name) => path.join(dir, name);
const write = (name, data) => writeFileSync(file(name), data);
const home = homedir();
const codexHome = process.env.CODEX_HOME || path.join(home, ".codex");
for (const key of Object.keys(process.env))
  if (/^(CODEX_|OPENAI_|ELECTRON_RENDERER_URL)/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
if (multiLive) seedConnection(root);
const bin = path.join(root, ".local", "bin");
mkdirSync(bin, { recursive: true });
if (live) {
  process.env.TEST_CODEX_HOME = codexHome;
  process.env.TEST_USER_HOME = home;
  const codex = [
    ...(process.env.ZHIYUAN_TEST_CODEX ? [process.env.ZHIYUAN_TEST_CODEX] : []),
    path.join(home, ".local/bin/codex"),
    "/Applications/Codex.app/Contents/Resources/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    ...(process.env.PATH ?? "").split(path.delimiter).map((p) => path.join(p, "codex"))
  ].find((p) => existsSync(p) && path.isAbsolute(p));
  assert.ok(codex);
  process.env.TEST_CODEX_BIN = codex;
  writeFileSync(
    path.join(bin, "codex"),
    '#!/bin/sh\n[ "$1" = "exec" ] || exit 1\nshift\nexport HOME="$TEST_USER_HOME" CODEX_HOME="$TEST_CODEX_HOME"\nexec "$TEST_CODEX_BIN" exec --ephemeral "$@"\n',
    { mode: 0o700 }
  );
}
const secret = randomBytes(6).toString("hex");
const marker = randomBytes(6).toString("hex");
write("概述.md", "# 青屿\n本项目识别码 " + marker + "。\n预留资金为 6 万元。\n");
write("不分享.md", secret);
write("无文本.pdf", "not pdf");
const pdf = await require("pdf-lib").PDFDocument.create();
pdf.addPage().drawText("Project Blue — June 12");
pdf.addPage().drawText("Approval requires two signatures.");
write("通知.pdf", await pdf.save());
const { parseOffice } = await import(require.resolve("officeparser/slim"));
const word = await parseOffice(Buffer.from("{\\rtf1\\ansi Review date June 15\\par Team Blue}"), {
  fileType: "rtf",
  allowRemoteAssets: false
});
write("评审.docx", (await word.to("docx")).value);
const xlsx = require("@e965/xlsx");
function budget(n) {
  const book = xlsx.utils.book_new();
  for (const row of [
    ["Budget", n],
    ["Hidden", secret]
  ])
    xlsx.utils.book_append_sheet(
      book,
      xlsx.utils.aoa_to_sheet([
        ["item", "amount"],
        ["青屿总预算（万元）", row[1]]
      ]),
      row[0]
    );
  book.Workbook = { Sheets: [{}, { Hidden: 1 }] };
  write("预算.xlsx", xlsx.write(book, { type: "buffer", bookType: "xlsx" }));
}
budget(42);
const originalBudget = readFileSync(file("预算.xlsx"));
const selected = ["概述.md", "通知.pdf", "评审.docx", "预算.xlsx"];
const screenshot = process.env.KNOWLEDGE_SHOTS;
process.argv = [process.execPath, fileURLToPath(import.meta.url), file(selected[0])];
let copied = false;
clipboard.writeText = () => {
  copied = true;
};
async function mcp() {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../skills/zhiyuan-notes/scripts/zhiyuan.mjs", import.meta.url)), "mcp"],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "inherit"] }
  );
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function request(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const next = await lines.next();
    assert.ok(!next.done);
    return JSON.parse(next.value).result;
  }
  await request("initialize", { protocolVersion: "2025-06-18" });
  return {
    stop: () => child.stdin.end(),
    async get(task, args = {}, error = false) {
      const r = await request("tools/call", { name: "zhiyuan_knowledge", arguments: { task, ...args } });
      assert.equal(r.isError, error);
      return !error && JSON.parse(r.content[0].text);
    }
  };
}
// The two clients see identical raw files. Only the edited, reviewed pages
// contain the proof markers. Check actual tool responses as well as answers.
async function verifyClient(task, name, expected, forbidden) {
  const cwd = path.join(root, "agent-" + name);
  mkdirSync(cwd);
  const cli = process.env.TEST_CODEX_BIN;
  const adapter = fileURLToPath(new URL("../skills/zhiyuan-notes/scripts/zhiyuan.mjs", import.meta.url));
  const server =
    "mcp_servers.zhiyuan_notes={command=" +
    JSON.stringify(process.execPath) +
    ",args=" +
    JSON.stringify([adapter, "mcp"]) +
    ',default_tools_approval_mode="approve",env={ELECTRON_RUN_AS_NODE="1",HOME=' +
    JSON.stringify(root) +
    "}}";
  const child = spawn(
    cli,
    [
      "exec",
      "--ignore-user-config",
      "--ephemeral",
      "--skip-git-repo-check",
      "--no-read-memories",
      "--no-subagents",
      "--json",
      "--web-search",
      "disabled",
      "--effort",
      "low",
      "-s",
      "read-only",
      "-c",
      "features.shell_tool=false",
      "-c",
      "features.apps=false",
      "-c",
      server,
      "-"
    ],
    {
      cwd,
      env: { ...process.env, HOME: home, CODEX_HOME: codexHome },
      timeout: 175000,
      stdio: ["pipe", "pipe", "pipe"]
    }
  );
  const done = new Promise((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  child.stderr.resume();
  child.stdin.end(
    "Synthetic local integration test. Use only zhiyuan_notes with this temporary task key " +
      task +
      ". First call zhiyuan_catalog, then call zhiyuan_knowledge with no query to list every available topic, then call zhiyuan_knowledge again with the returned ref to read the full page. Answer with just the exact token following PROOF. Do not repeat the task key."
  );
  const bodies = [];
  let reply = "";
  for await (const line of createInterface({ input: child.stdout })) {
    const event = JSON.parse(line);
    if (event.type !== "item.completed") continue;
    if (event.item.type === "mcp_tool_call") bodies.push(JSON.stringify(event.item.result ?? null));
    if (event.item.type === "agent_message") reply = event.item.text;
  }
  assert.equal(await done, 0, name + " client exited unsuccessfully");
  assert.ok(bodies.length >= 3 && bodies.join("").includes(expected), name + " missing authorized tool response");
  assert.ok(!bodies.join("").includes(forbidden) && !reply.includes(forbidden), name + " unauthorized content");
  assert.ok(reply.includes(expected), name + " incorrect response");
}

async function exercise(win) {
  const web = win.webContents;
  const menus = itemMenus(web);
  web.setBackgroundThrottling(false);
  const js = (code) => web.executeJavaScript(code);
  const q = (s) => "document.querySelector(" + JSON.stringify(s) + ")";
  async function until(fn, name, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await fn()) return;
      await wait(100);
    }
    console.error((await js("document.body.innerText")).slice(-900));
    throw new Error("Timed out " + name);
  }
  const present = (s) => js("!!" + q(s));
  const has = (s) => until(() => present(s), s);
  async function click(s) {
    await has(s);
    await js(q(s) + ".click()");
    await wait(80);
  }
  const key = (s, val) =>
    js(
      "(()=>{const n=" +
        q(s) +
        "; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(n),'value').set.call(n," +
        JSON.stringify(val) +
        "); n.dispatchEvent(new Event('input',{bubbles:true}));})()"
    );
  const call = async (method, params) => {
    const r = await js("window.api.collaboration." + method + "(" + JSON.stringify(params) + ")");
    assert.ok(r.ok, JSON.stringify(r.error));
    return r.value;
  };
  const state = () => call("knowledge", { library: "main", type: "list" });
  async function shot(name) {
    if (!screenshot) return;
    await wait(350);
    writeFileSync(path.join(screenshot, name + ".png"), (await web.capturePage()).toPNG());
  }
  async function run(prompt) {
    if (prompt) await key("[data-kb-purpose]", prompt);
    await click("[data-kb-submit]:enabled");
    await until(
      async () => {
        const view = await state();
        if (view.error) throw new Error("Model: " + view.error);
        return view.drafts.length > 0;
      },
      "live model result",
      225000
    );
    await click('[data-kb-row="draft"]');
    await has("[data-kb-apply]");
    const d = (await state()).drafts[0];
    assert.equal(d.conflict, false);
    assert.ok(!JSON.stringify(d).includes(secret));
    assert.ok(d.citations.length > 0);
    return d;
  }
  await has("[data-active-note] .cm-content");
  await click("[data-knowledge-entry]");
  await click("[data-kb-add-source]");
  for (const name of selected) await click('[data-kb-check="' + name + '"]');
  await click("[data-kb-import]:enabled");
  await has("[data-kb-submit]:enabled");
  const docs = (await state()).sources;
  assert.equal(docs.length, 4);
  assert.ok(
    docs.every((s) => s.version),
    JSON.stringify(docs)
  );
  for (const [term, loc] of [
    ["signatures", "p.2"],
    ["June 15", "¶1"],
    ["42", "Budget · R2"],
    [marker, "L2"]
  ]) {
    const matches = await call("knowledgeSearch", { library: "main", query: term });
    assert.ok(
      matches.hits.some((h) => h.loc === loc),
      JSON.stringify(matches)
    );
  }
  assert.equal((await call("knowledgeSearch", { library: "main", query: secret })).total, 0);
  await key("[data-kb-purpose]", "原稿继续");
  await click("[data-kb-more-sources]");
  await has("[data-kb-import]");
  await click("[data-kb-back]");
  assert.equal(await js(q("[data-kb-purpose]") + ".value"), "原稿继续");
  assert.equal(await js("document.querySelectorAll('[data-kb-check]:checked').length"), 4);
  await key("[data-kb-purpose]", "根据项目资料整理预算与评审安排，标注出处和待确认事项。");
  await shot("kb-scope");
  console.log("Four extracted formats, location search, private file and hidden sheet isolation passed");
  const search = q("[data-kb-search]");
  await key("[data-kb-search]", "   ");
  await has("[data-kb-tab][aria-pressed=true]");
  await key("[data-kb-search]", "no-such-source-" + marker);
  await until(() => js(q("[data-kb-results]") + "?.textContent.includes('未找到')"), "empty search");
  await click("[data-clear-kb-search]");
  assert.ok(await js("document.activeElement === " + search));
  assert.equal(await js(search + ".value"), "");
  await key("[data-kb-search]", marker);
  await key("[data-kb-search]", "signatures");
  await click('[data-kb-row="source"]');
  await has("[data-kb-source]");
  await menus.open("[data-kb-row=source]");
  await has("[data-kb-remove]");
  await menus.dismiss();
  await has("[data-kb-source]");
  for (const composing of [true, false]) {
    await js(
      search +
        ".dispatchEvent(new KeyboardEvent('keydown',{key:'Escape', bubbles:true, cancelable:true, isComposing:" +
        composing +
        "}))"
    );
    await until(
      () => js(search + ".value === " + JSON.stringify(composing ? "signatures" : "")),
      "composition-safe Escape"
    );
  }
  await has("[data-kb-source]");
  await click("[data-kb-compose]");
  if (!live || multiLive) {
    const act = (library, type, payload = {}) => call("knowledge", { library, type, ...payload });
    await click("[data-kb-create]");
    await key("[data-kb-name]", "复核");
    await click("[data-kb-confirm]:enabled");
    const lib = (await state()).libraries[1].id;
    const main = '[data-kb-library="main"]',
      second = '[data-kb-library="' + lib + '"]';
    await has(second + "[aria-current=true]");
    await click(main);
    await click("[data-kb-compose]");
    await key("[data-kb-purpose]", "保留这段未提交的说明");
    await menus.open(second);
    await has(main + "[aria-current=true]");
    await menus.choose("[data-kb-rename]");
    await key("[data-kb-name]", "财务复核");
    await click("[data-kb-confirm]:enabled");
    assert.equal((await state()).libraries[1].name, "财务复核");
    await has(main + "[aria-current=true]");
    assert.equal(await js(q("[data-kb-purpose]") + ".value"), "保留这段未提交的说明");
    await menus.open(second);
    await menus.choose("[data-kb-add-sources]");
    await click("[data-kb-reuse]");
    assert.equal(await js("document.querySelectorAll('[data-kb-check]').length"), 4);
    await click('[data-kb-check="概述.md"]');
    await click("[data-kb-import]");
    await has("[data-kb-submit]");
    assert.equal((await act(lib, "list")).sources.length, 1);
    await click('[data-kb-library="all"]');
    await key("[data-kb-search]", marker);
    await has("[data-kb-membership]");
    assert.equal(await js("document.querySelectorAll('[data-kb-row=source]').length"), 1);
    assert.equal(await js("document.querySelectorAll('[data-kb-membership]').length"), 2);
    await menus.open("[data-kb-row=source]");
    assert.ok(!(await present("[data-kb-remove]")), "No unscoped removal of a shared source");
    // Send Escape to the old focus target as if menu autofocus had not run yet.
    await js(search + ".dispatchEvent(new KeyboardEvent('keydown',{key:'Escape', bubbles:true, cancelable:true}))");
    await until(() => js("!document.querySelector('[role=menu]')"), "Escape closes the menu");
    assert.equal(await js(search + ".value"), marker);
    await menus.open("[data-kb-row=source]");
    await menus.dismiss();
    assert.equal(await js(search + ".value"), marker);
    await click('[data-kb-membership="' + lib + '"]');
    await has("[data-kb-source]");
    assert.ok((await js(q("[data-kb-owner]") + ".innerText")).includes("财务复核"));
    await shot("kb-cross");
    await click("[data-git-toggle]");
    await click("[data-knowledge-entry]");
    await has("[data-kb-source]");
    await click(second);
    assert.equal((await call("knowledgeSearch", { library: lib, query: "signatures" })).total, 0);
    assert.equal((await call("knowledgeSearch", { library: "all", query: "signatures" })).total, 1);
    console.log("Multiple libraries, deduplicated results, source reuse, links and navigation passed");
    if (!multiLive) {
      const meta = ".zhiyuan/knowledge/libraries/" + lib + "/index.json";
      const before = readFileSync(file(meta), "utf8");
      const content = readFileSync(file("概述.md"), "utf8");
      write(meta, "{");
      await click(main);
      await has("[data-kb-add-source]");
      assert.equal((await call("knowledgeSearch", { library: "all", query: marker })).total, 1);
      await click(second);
      await has("[data-metadata-issue=library]");
      await click("[data-restore-metadata]");
      await click("[data-confirm-metadata]");
      await until(() => js("!document.querySelector('[data-metadata-issue]')"), "restored one library");
      assert.equal(readFileSync(file(meta), "utf8"), before);
      assert.equal(readFileSync(file("概述.md"), "utf8"), content);
      console.log("Damaged library isolated, cross-library search and recovery passed");
    }
    if (multiLive) {
      const ids = ["main", lib];
      const proofs = ids.map(() => randomBytes(9).toString("hex"));
      const published = await Promise.all(
        ids.map(async (id, i) => {
          const files = (await act(id, "list")).sources
            .filter((s) => s.file === "概述.md")
            .map(({ file, version }) => ({ file, version }));
          await act(id, "start", {
            job: { files, purpose: "整理青屿的预留资金和项目识别码，给出出处。", question: false }
          });
          await until(
            async () => {
              const value = await act(id, "list");
              if (value.error) throw new Error(value.error);
              return !!value.drafts.length;
            },
            "parallel organization",
            220000
          );
          const draft = (await act(id, "list")).drafts[0];
          assert.ok(draft.after.includes(marker) && !draft.after.includes(secret));
          return { draft, replacement: draft.after + "\nPROOF " + proofs[i] + "\n" };
        })
      );
      for (const [i, id] of ids.entries())
        await act(id, "apply", { id: published[i].draft.id, replacement: published[i].replacement });
      assert.notEqual(published[0].draft.file, published[1].draft.file);
      await click("[data-files-toggle]");
      await js('window.dispatchEvent(new CustomEvent("app:note-collaboration"))');
      await has("[data-share-knowledge]");
      assert.equal(await js("document.querySelectorAll('[data-share-knowledge]:checked').length"), 0);
      await click('[data-share-knowledge="main"]:enabled');
      assert.equal(await js("document.querySelectorAll('[data-share-knowledge]:checked').length"), 1);
      await js(q('[data-share-knowledge="main"]') + ".scrollIntoView({block:'center'})");
      await shot("kb-grants");
      const grant = async (knowledge) =>
        (await call("start", { scope: "note", ids: ["概述.md"], knowledge, folder: "", readOnly: true })).task;
      const keys = [await grant([ids[0]]), await grant([ids[1]])];
      await Promise.all(keys.map((task, i) => verifyClient(task, "reader" + i, proofs[i], proofs[1 - i])));
      for (const task of keys) await call("stop", task);
      const both = await grant(ids),
        only = await grant([lib]);
      const a = await mcp(),
        b = await mcp();
      const items = (await a.get(both)).items;
      assert.equal(items.length, 2);
      assert.equal((await a.get(both, { library: "财务复核" })).items.length, 1);
      await b.get(only, { ref: items[0].ref }, true);
      await b.get(only, { library: "默认知识库" }, true);
      await act(lib, "remove", { files: ["概述.md"] });
      assert.equal((await a.get(both)).items.length, 1);
      await act(lib, "add", { files: ["概述.md"] });
      assert.equal((await b.get(only)).items.length, 0);
      await call("stop", both);
      await call("stop", only);
      a.stop();
      b.stop();
      console.log(
        "Two real simultaneous clients, grant-specific text, cross-grant denial, union and revocation passed"
      );
      return;
    }
    await click("[data-kb-add-source]");
    await click('[data-kb-check="预算.xlsx"]');
    await click("[data-kb-import]");
    await has("[data-kb-purpose]");
    await key("[data-kb-purpose]", "只在财务库");
    await click("[data-files-toggle]");
    await click("[data-knowledge-entry]");
    assert.equal(await js(q("[data-kb-purpose]") + ".value"), "只在财务库");
    await click(second);
    await menus.open(second);
    await menus.choose("[data-kb-delete]");
    await click("[data-kb-confirm]");
    await has(main + "[aria-current=true]");
    assert.equal((await state()).libraries.length, 1);
    assert.equal((await state()).sources.length, 4);
    await call("knowledge", { library: "main", type: "add", files: ["无文本.pdf"] });
    assert.equal((await state()).sources.find((s) => s.file === "无文本.pdf").state, "unreadable");
    await click("[data-kb-tab=sources]");
    const reading = '[data-kb-row=source][data-id="概述.md"]';
    await click(reading);
    await has("[data-kb-source]");
    const removed = '[data-kb-row=source][data-id="无文本.pdf"]';
    await menus.open(removed);
    await has("[data-kb-organize][data-disabled]");
    await menus.choose("[data-kb-remove]");
    await has("[data-kb-confirm]");
    assert.ok((await js(q("[role=dialog]") + ".innerText")).includes("无文本.pdf"));
    await click("[data-kb-confirm]");
    await until(() => js("!" + q(removed)), "unlink only right-clicked source");
    await has(reading + "[aria-current=true]");
    assert.ok(existsSync(file("无文本.pdf")));
    await menus.open(main);
    await has("[data-kb-delete][data-disabled]");
    await menus.dismiss();
    await click('[data-kb-tab="care"]');
    await has('[data-kb-row="source"]');
    // A result page can end far below the fold. Paging must return to the first match.
    write("分页.md", Array.from({ length: 112 }, (_, i) => "分页测试 " + i).join("\n"));
    await act("main", "add", { files: ["分页.md"] });
    await key("[data-kb-search]", "分页测试");
    await has("[data-kb-page=next]");
    const viewport = q("[data-kb-results]") + ".parentElement";
    await js(q("[data-kb-occurrences]") + ".click()");
    await js(viewport + ".scrollTop=500");
    assert.ok(await js(viewport + ".scrollTop>0"));
    await click("[data-kb-page=next]:enabled");
    await has("[data-kb-page=prev]:enabled");
    assert.equal(await js(viewport + ".scrollTop"), 0);
    await click("[data-kb-page=next]:enabled");
    await until(() => js("!" + q("[data-kb-page=next]")), "last results page");
    await click("[data-kb-page=prev]:enabled");
    await has("[data-kb-page=next]:enabled");
    assert.equal(copied, false);
    return;
  }
  const d = await run(
    "请将四份资料整理为青屿预算说明，必须写出概述中的识别码、表格中的总预算与预留款、通知和评审时间。逐份引用原话。"
  );
  assert.ok(d.after.includes(marker));
  assert.ok(d.after.includes("42"));
  assert.ok(!existsSync(file(d.file)));
  await click("[data-kb-footnote]");
  await has("[data-kb-quote]");
  await shot("kb-result");
  await click("[data-kb-follow]");
  await has("[data-kb-source] [data-kb-hit]");
  await click("[data-kb-back]");
  await has("[data-kb-preview]");
  await click("[data-kb-apply]:enabled");
  await has("[data-kb-topic]");
  const read = () => readFileSync(file(d.file), "utf8");
  assert.equal(read(), d.after);
  console.log("Live organization, verified evidence and approval passed");
  const a = await mcp(),
    b = await mcp();
  const full = (
    await call("start", {
      scope: "note",
      ids: ["概述.md"],
      documents: selected.slice(1),
      knowledge: ["main"],
      folder: "",
      readOnly: true
    })
  ).task;
  const limited = (
    await call("start", {
      scope: "materials",
      ids: [],
      documents: ["预算.xlsx"],
      knowledge: ["main"],
      folder: "",
      readOnly: true
    })
  ).task;
  const shared = (await a.get(full)).items;
  assert.equal(shared.length, 1);
  const ref = shared[0].ref;
  assert.ok((await a.get(full, { ref })).text.includes(marker));
  assert.equal((await b.get(limited)).items.length, 0);
  await b.get(limited, { ref }, true);
  await b.get(full, { ref }, true);
  await call("stop", limited);
  b.stop();
  console.log("Simultaneous full and partial knowledge grants are isolated");
  await shot("kb-published");
  await key("[data-kb-search]", marker);
  await has('[data-kb-row="topic"]');
  await menus.open("[data-kb-row=topic]");
  await has("[data-kb-ask-sources]");
  await menus.dismiss();
  await key("[data-kb-search]", "");
  await click("[data-kb-ask]");
  await click('[data-kb-check="概述.md"]');
  await click('[data-kb-check="预算.xlsx"]');
  assert.ok(!(await present("[data-kb-include]")));
  const answer = await run("青屿总预算减去预留款是多少万元？用阿拉伯数字，给出计算及依据。");
  assert.ok(answer.after.includes("36"));
  assert.equal(answer.sources.length, 2);
  assert.equal(answer.question, true);
  await click("[data-kb-reject]");
  await click("[data-kb-reject]");
  assert.equal((await state()).drafts.length, 0);
  assert.equal(read(), d.after);
  console.log("Scoped answer from two sources and discard passed");
  budget(45);
  assert.equal((await a.get(full)).items.length, 0);
  await a.get(full, { ref }, true);
  await call("stop", full);
  a.stop();
  await click('[data-kb-tab="care"]');
  await until(() => present('[data-kb-row="topic"]'), "automatic stale detection");
  await click('[data-kb-row="topic"]');
  await click("[data-kb-update]");
  const update = await run("根据最新预算表更新总预算，请用阿拉伯数字。保留原来其他事实。");
  assert.ok(update.after.includes("45"));
  assert.equal(update.before, d.after);
  await has("[data-comparison]");
  await shot("kb-diff");
  await click("[data-kb-apply]:enabled");
  await has("[data-kb-topic]");
  assert.equal(read(), update.after);
  await click("[data-kb-ask]");
  for (const name of selected) await click('[data-kb-check="' + name + '"]');
  await click("[data-kb-include]");
  const resumed = await run("根据最新原件和已审核的知识页确认当前项目预算。请用阿拉伯数字给出总预算。");
  assert.ok(resumed.after.includes("45"));
  await click("[data-kb-reject]");
  await click("[data-kb-reject]");
  console.log("New live conversation retrieved the updated value");
  const history = (await call("history")).items.filter((h) => h.file === d.file);
  assert.equal(history.length, 2);
  const revision = await call("revision", history[0].id);
  await call("restore", { id: revision.id, side: "before", head: revision.head });
  assert.equal(read(), d.after);
  const restored = (await state()).topics[0];
  assert.deepEqual(restored.citations, d.citations);
  assert.equal(restored.state, "stale");
  console.log("Live update, diff, task history and safe file restoration passed");
  await click("[data-kb-compose]");
  if (!(await present("[data-kb-submit]:enabled"))) await click('[data-kb-check="概述.md"]');
  await click("[data-kb-submit]:enabled");
  await click("[data-kb-stop]");
  await wait(600);
  assert.equal((await state()).drafts.length, 0);
  assert.equal(copied, false);
  write("预算.xlsx", originalBudget);
  // A moved source must be byte-identical. Use a file with a deterministic fixture.
  const old = "概述.md",
    moved = "概述（已归档）.md";
  renameSync(file(old), file(moved));
  await click('[data-kb-tab="care"]');
  await click("[data-kb-list] [data-item-more]");
  await menus.choose("[data-kb-refresh]");
  await until(
    () => js("!!Array.from(document.querySelectorAll('[data-kb-row=source]')).find(r=>r.innerText.includes('概述'))"),
    "missing source"
  );
  await js(
    "Array.from(document.querySelectorAll('[data-kb-row=source]')).find(r=>r.innerText.includes('概述')).click()"
  );
  await has("[data-kb-new-path]");
  await until(
    () => js("Array.from(" + q("[data-kb-new-path]") + ".options).some(o=>o.value===" + JSON.stringify(moved) + ")"),
    "renamed candidate"
  );
  await js(
    "(()=>{const n=" +
      q("[data-kb-new-path]") +
      ";n.value=" +
      JSON.stringify(moved) +
      ";n.dispatchEvent(new Event('change',{bubbles:true}));})()"
  );
  await click("[data-kb-relink]:enabled");
  await has("[data-comparison]");
  const repair = (await state()).drafts[0];
  assert.equal(repair.relink, old);
  assert.equal(read(), d.after);
  assert.ok(repair.after.includes(moved));
  await click("[data-kb-apply]:enabled");
  await has("[data-kb-topic]");
  assert.equal(read(), repair.after);
  assert.ok(!(await state()).sources.some((s) => s.file === old));
  console.log("Citation round trip, cancellation, reviewed source move and link repair passed");
}
let done = false;
function finish(err) {
  if (done) return;
  done = true;
  if (err) console.error(err.stack ?? err);
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  app.exit(err ? 1 : 0);
}
setTimeout(() => finish(new Error("Smoke timed out")), live ? 720000 : 60000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_, win) => {
  win.setFocusable(false);
  win.setIgnoreMouseEvents(true);
  win.setOpacity(0);
  win.setSize(1060, 670);
  win.webContents.once("did-finish-load", () => exercise(win).then(() => finish(), finish));
});
await import("../apps/desktop/out/main/index.js");
