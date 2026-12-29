// Temporary desktop profile and generated sources only. Set ZHIYUAN_LIVE_TEST=1
// to exercise the user's installed Codex with disposable threads.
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
const live = process.env.ZHIYUAN_LIVE_TEST === "1";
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
async function exercise(win) {
  const web = win.webContents;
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
  const state = () => call("knowledge", { type: "list" });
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
    const matches = await call("knowledgeSearch", { query: term });
    assert.ok(
      matches.hits.some((h) => h.loc === loc),
      JSON.stringify(matches)
    );
  }
  assert.equal((await call("knowledgeSearch", { query: secret })).total, 0);
  await key("[data-kb-purpose]", "原稿继续");
  await click("[data-kb-more-sources]");
  await has("[data-kb-import]");
  await click("[data-kb-back]");
  assert.equal(await js(q("[data-kb-purpose]") + ".value"), "原稿继续");
  assert.equal(await js("document.querySelectorAll('[data-kb-check]:checked').length"), 4);
  await key("[data-kb-purpose]", "根据项目资料整理预算与评审安排，标注出处和待确认事项。");
  await shot("kb-scope");
  console.log("Four extracted formats, location search, private file and hidden sheet isolation passed");
  await key("[data-kb-search]", "signatures");
  await click('[data-kb-row="source"]');
  await has("[data-kb-source]");
  await key("[data-kb-search]", "");
  await click("[data-kb-compose]");
  if (!live) {
    await call("knowledge", { type: "add", files: ["无文本.pdf"] });
    assert.equal((await state()).sources.find((s) => s.file === "无文本.pdf").state, "unreadable");
    await call("knowledge", { type: "remove", files: ["无文本.pdf"] });
    await click('[data-kb-tab="care"]');
    await has('[data-kb-row="source"]');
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
      knowledge: true,
      folder: "",
      readOnly: true
    })
  ).task;
  const limited = (
    await call("start", {
      scope: "materials",
      ids: [],
      documents: ["预算.xlsx"],
      knowledge: true,
      folder: "",
      readOnly: true
    })
  ).task;
  assert.equal((await a.get(full)).items.length, 1);
  assert.ok((await a.get(full, { ref: "k1" })).text.includes(marker));
  assert.equal((await b.get(limited)).items.length, 0);
  await b.get(limited, { ref: "k1" }, true);
  await b.get(full, { ref: "k1" }, true);
  await call("stop", limited);
  b.stop();
  console.log("Simultaneous full and partial knowledge grants are isolated");
  await shot("kb-published");
  await key("[data-kb-search]", marker);
  await has('[data-kb-row="topic"]');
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
  await a.get(full, { ref: "k1" }, true);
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
  await click("[data-kb-refresh]");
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
