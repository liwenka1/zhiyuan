// Exercise parallel connections using a temporary desktop profile. Live turns
// use the logged-in CLI only when explicitly enabled, with synthetic data only.
import { itemMenus } from "./menu-fixture.mjs";
import { app, clipboard } from "electron";
import { seedConnection } from "./connection-fixture.mjs";
import { gzipSync } from "node:zlib";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const live = process.env.ZHIYUAN_PARALLEL_LIVE === "1";
const originalEnv = { ...process.env };
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "zy-parallel-")));
const workspace = path.join(root, "Workspace");
const adapter = fileURLToPath(new URL("../skills/zhiyuan-notes/scripts/zhiyuan.mjs", import.meta.url));
for (const key of Object.keys(process.env))
  if (/^(CODEX_|OPENAI_|ELECTRON_RENDERER_URL)/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, ".codex") });
for (const key of ["appData", "userData", "sessionData", "logs"]) {
  mkdirSync(path.join(root, key));
  app.setPath(key, path.join(root, key));
}
seedConnection(root);
mkdirSync(workspace);
const tokens = { alpha: randomBytes(6).toString("hex"), beta: randomBytes(6).toString("hex") };
for (const [name, marker] of Object.entries(tokens))
  writeFileSync(
    path.join(workspace, name + ".md"),
    "# " + name + "\n\n" + marker + "\n" + (!live && name === "alpha" ? "正文".repeat(160) : "")
  );
writeFileSync(path.join(workspace, "private.md"), "private sample");
const fixture = (file, data) => writeFileSync(path.join(workspace, file), data);
const require = createRequire(new URL("../apps/desktop/package.json", import.meta.url));
const docMarker = randomBytes(7).toString("hex");
const wordMarker = randomBytes(7).toString("hex");
const historyMarker = randomBytes(8).toString("hex");
const chatMarker = randomBytes(8).toString("hex");
const sheetMarker = randomBytes(7).toString("hex");
const pdf = await require("pdf-lib").PDFDocument.create();
pdf.addPage().drawText(docMarker);
pdf.addPage();
pdf.addPage().drawText("Third Page");
fixture("sample.pdf", await pdf.save());
if (!live)
  fixture(
    "unshared.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XwM/UQAAAABJRU5ErkJggg==",
      "base64"
    )
  );
const { parseOffice } = await import(require.resolve("officeparser/slim"));
const text = Buffer.from("{\\rtf1\\ansi Written Example " + wordMarker + "\\par Next text}");
fixture("memo.rtf", text);
const word = await parseOffice(text, { fileType: "rtf", allowRemoteAssets: false });
for (const format of ["docx", "odt"]) fixture("memo." + format, (await word.to(format)).value);
if (process.platform === "darwin")
  execFileSync("/usr/bin/textutil", [
    "-convert",
    "doc",
    "-output",
    path.join(workspace, "memo.doc"),
    path.join(workspace, "memo.rtf")
  ]);
const xlsx = require("@e965/xlsx");
const book = xlsx.utils.book_new();
for (const label of ["first", "budget", "hidden"])
  xlsx.utils.book_append_sheet(
    book,
    xlsx.utils.aoa_to_sheet([
      [label, "value"],
      ["test", label === "budget" ? sheetMarker : label]
    ]),
    label
  );
book.Workbook = { Sheets: [{}, {}, { Hidden: 1 }] };
for (const format of ["xls", "xlsx", "ods"])
  fixture("table." + format, xlsx.write(book, { type: "buffer", bookType: format }));
fixture("grid.csv", 'label,value\n"two, words",001\n');
fixture("grid.tsv", "a\tb\nc\t" + "d".repeat(20000) + "tail");
fixture("broken.pdf", "invalid");
fixture("other.csv", "secret,omitted");
const docs = [
  "sample.pdf",
  "memo.docx",
  "memo.odt",
  "memo.rtf",
  "table.xls",
  "table.xlsx",
  "table.ods",
  "grid.csv",
  "grid.tsv",
  "broken.pdf"
];
if (process.platform === "darwin") docs.push("memo.doc");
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
  async function call(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const row = await lines.next();
    assert.ok(!row.done);
    const response = JSON.parse(row.value);
    assert.equal(response.id, id);
    return response.result;
  }
  await call("initialize", { protocolVersion: "2025-06-18" });
  return async (method, args = {}, expectError = false, thread = "one") => {
    const result = await call("tools/call", {
      name: "zhiyuan_" + method,
      arguments: args,
      _meta: { "x-codex-turn-metadata": { thread_id: thread } }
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
  if (!live) {
    win.setSize(1000, 620);
    async function shot(name) {
      if (!process.env.ZHIYUAN_SHOTS) return;
      await delay(200);
      writeFileSync(path.join(process.env.ZHIYUAN_SHOTS, name + ".png"), (await web.capturePage()).toPNG());
    }
    const cancel = async () => {
      await js(
        'document.querySelector("[data-collaboration-panel]").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))'
      );
      await wait(() => js('!document.querySelector("[data-collaboration-panel]")'), "close authorization");
    };
    const selected = () =>
      js("Array.from(document.querySelectorAll('[data-shared-document]:checked'),el=>el.dataset.sharedDocument)");
    await click("[data-file-filter-trigger]");
    await click("[data-file-type=all]");
    await click("[data-file-filter-trigger]");
    const mark = async (file, tag) => {
      await wait(() => choose("[data-note-item] button", file, "?.textContent"), "file " + file);
      await choose("[data-note-item] button", file, ".dataset.menuTest=" + JSON.stringify(tag));
    };
    await mark("sample.pdf", "pdf");
    await click("[data-menu-test=pdf]");
    await has("[data-menu-test=pdf][aria-current=true]");
    await has("[data-active-note][data-note-preview]");
    await has("[data-file-more-trigger]:not([disabled])");
    await wait(() => js("!document.querySelector('[data-file-more-trigger]').closest('[inert]')"), "preview ready");
    await click("[data-file-more-trigger]");
    await click("[data-file-more-menu] [data-collaborate-files]");
    await has("[data-scope=materials]:checked");
    assert.deepEqual(await selected(), ["sample.pdf"]);
    assert.match(await js(query("[data-share-targets]") + ".innerText"), /sample\.pdf/);
    await cancel();
    await click("[data-collaboration-toggle]");
    await click("[data-new-task]");
    await has("[data-scope=materials]:checked");
    assert.deepEqual(await selected(), []);
    await has("[data-start-task]:disabled");
    await has("[data-add-recent-file]");
    await click("[data-add-recent-file]");
    assert.deepEqual(await selected(), ["sample.pdf"]);
    await cancel();
    await click("[data-files-toggle]");
    await mark("memo.docx", "docx");
    await mark("sample.pdf", "pdf");
    await mark("alpha", "alpha");
    await mark("unshared.png", "image");
    await menus.open("[data-menu-test=alpha]");
    await menus.choose("[data-menu-copy-path]");
    assert.ok(copied);
    copied = false;
    await has("[data-sonner-toast][data-type=success]");
    await menus.open("[data-menu-test=docx]");
    await menus.choose("[data-collaborate-files]");
    await has("[data-scope=materials]:checked");
    assert.deepEqual(await selected(), ["memo.docx"]);
    await wait(
      () => js("!document.querySelector('[data-sonner-toast][data-type=success]:not([data-removed=true])')"),
      "dismiss passive toast"
    );
    await wait(
      () =>
        js(
          "((e)=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})(" +
            query("[data-start-task]") +
            ")"
        ),
      "unobstructed grant after copying a path"
    );
    await has("[data-menu-test=pdf][aria-current=true]");
    await click("[data-scope=workspace]");
    assert.deepEqual(await selected(), []);
    await cancel();
    await menus.open("[data-menu-test=alpha]");
    await menus.choose("[data-collaborate-files]");
    await has("[data-scope=note]:checked");
    assert.equal(await js(query("[data-share-targets]") + ".textContent"), "alpha.md");
    await cancel();
    await js(query("[data-menu-test=image]") + ".dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))");
    await js(query("[data-menu-test=docx]") + ".dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))");
    await menus.open("[data-menu-test=docx]");
    await menus.choose("[data-collaborate-files]");
    await has("[data-skipped-files]");
    await click("[data-skipped-files] summary");
    assert.equal(await js(query("[data-skipped-files] li") + ".textContent"), "unshared.png");
    await has("[data-share-targets] button");
    await click("[data-share-targets] button");
    assert.deepEqual((await selected()).sort(), ["memo.docx", "sample.pdf"]);
    assert.equal(await js("document.querySelector('[data-share-targets]').innerText.includes('unshared.png')"), false);
    await shot("mixed-files");
    await cancel();
    await click("[data-menu-test=alpha]");
    await has("[data-active-note] .cm-content");
    const cm = query("[data-active-note] .cm-content") + ".cmTile.root.view";
    await js(cm + ".dispatch({selection:{anchor:0,head:220}})");
    await menus.open("[data-active-note] .cm-content", true);
    await shot("editor-actions");
    await menus.choose("[data-collaborate-selection]");
    await has("[data-scope=selection]:checked");
    await click("[data-selection-preview] summary");
    assert.equal(await js(query("[data-selection-preview] p") + ".textContent.length"), 220);
    const fits = "((e)=>e.scrollWidth<=e.clientWidth)(" + query("[data-collaboration-options]") + ")";
    assert.equal(await js(fits), true, "no horizontal scrolling for Chinese selection");
    await click("[data-selection-preview] summary");
    await wait(
      () =>
        js(
          "((e)=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})(" +
            query("[data-start-task]") +
            ")"
        ),
      "unobstructed grant"
    );
    await cancel();
    await js(cm + ".dispatch({selection:{anchor:0}})");
    assert.deepEqual(await sessions(), []);
    console.log("Verified global scope, explicit attachment, other file and scope changes without issuing a grant.");
  }
  const call = (method, args) => js("window.api.collaboration." + method + "(" + JSON.stringify(args) + ")");
  const grant = async (args) => {
    const result = await call("start", args);
    assert.ok(result.ok);
    return { task: result.value.task };
  };
  const decide = (task, id) => call("decide", { task, id, batch: [id], decision: "accept" });
  const seed = await client();
  const base = await grant({ scope: "note", folder: "", ids: ["private.md"], goal: "Historical decision" });
  const initial = (await seed("catalog", base)).items[0];
  const result = await seed("edit", {
    ...base,
    ref: initial.ref,
    version: initial.version,
    text: "private revision",
    reason: historyMarker
  });
  assert.ok((await decide(base.task, result.id)).ok);
  await call("stop", base.task);
  const revision = (await call("history")).value.items[0];
  const archive = path.join(
    app.getPath("userData"),
    "collaboration",
    createHash("sha256").update(workspace).digest("hex")
  );
  mkdirSync(archive, { recursive: true });
  const archivePath = path.join(archive, revision.groupId + ".gz");
  writeFileSync(
    archivePath,
    gzipSync(
      JSON.stringify({
        groupId: revision.groupId,
        threadId: randomUUID(),
        turnId: randomUUID(),
        created: Date.now(),
        title: "Saved discussion",
        starred: false,
        snapshot: "saved",
        messages: [{ role: "user", text: chatMarker, target: true }]
      })
    )
  );
  await click("[data-collaboration-toggle]");
  const approve = async (name, goal, readOnly = true) => {
    await wait(
      () => choose("[data-access-request]", goal, "?.textContent"),
      "request for " + goal,
      live ? 110000 : 10000
    );
    await choose("[data-access-request]", goal, '.querySelector("[data-review-request]").click()');
    await has("[data-scope=materials]:checked");
    await has("[data-start-task]:disabled");
    assert.equal(await js("document.querySelectorAll('[data-shared-document]:checked').length"), 0);
    await click("[data-scope=workspace]");
    await has('[data-shared-note="private.md"]');
    for (const other of ["alpha", "beta", "private"])
      if (other !== name) await click('[data-shared-note="' + other + '.md"]');
    const checkedFiles = async () =>
      js("Array.from(document.querySelectorAll('[data-shared-note]:checked'),el=>el.dataset.sharedNote)");
    assert.deepEqual(await checkedFiles(), [name + ".md"]);
    assert.equal(await js(query("[data-share-readonly]") + ".checked"), true);
    if (name === "alpha") {
      await click("[data-share-live]");
      await click("[data-access-history]");
      await click('[data-share-change="private.md"]');
      if (!live) {
        await click("[data-history-mode=chats]");
        await click("[data-share-chat]");
        await click("[data-history-mode=picked]");
        assert.equal(
          await js('document.querySelectorAll("[data-share-change]:checked,[data-share-chat]:checked").length'),
          2
        );
      }
      for (const file of live ? ["sample.pdf"] : docs) await click('[data-shared-document="' + file + '"]');
    } else if (live) {
      await click('[data-shared-document="table.xlsx"]');
      await click('[data-shared-document="memo.docx"]');
    }
    assert.deepEqual(await checkedFiles(), [name + ".md"]);
    assert.equal(await js("document.querySelectorAll('[data-shared-note]').length"), 3);
    if (!readOnly) await click("[data-share-readonly]");
    await click("[data-start-task]:enabled");
    await wait(() => js('!document.querySelector("[data-collaboration-panel]")'), "approval");
    await wait(async () => (await sessions()).some((s) => s.goal === goal), "session");
  };
  if (live) return runLive(approve, sessions);
  const [a, b, c] = await Promise.all([client(), client(), client()]);
  const [ta, tb, tc] = await Promise.all([
    a("request", { goal: "First" }),
    b("request", { goal: "Second" }),
    c("request", { goal: "Decline" })
  ]);
  assert.equal(ta.state, "pending");
  await wait(() => choose("[data-access-request]", "Decline", "?.textContent"), "decline");
  await choose("[data-access-request]", "Decline", '.querySelector("[data-deny-request]").click()');
  assert.equal((await c("wait", { ticket: tc.ticket })).state, "unavailable");
  assert.equal((await b("wait", { ticket: ta.ticket })).state, "unavailable");
  await approve("beta", "Second");
  await approve("alpha", "First", false);
  assert.equal(copied, false);
  const A = await a("wait", { ticket: ta.ticket }),
    B = await b("wait", { ticket: tb.ticket });
  assert.equal(A.state, "approved");
  assert.equal(B.state, "approved");
  assert.notEqual(A.task, B.task);
  for (const method of ["catalog", "status", "read", "reply", "context", "document", "history", "edit"]) {
    await a(method, B, true);
    await b(method, A, true);
  }
  await a("catalog", A, true, "different-thread");
  const cat = await a("catalog", A),
    catB = await b("catalog", B);
  assert.deepEqual(
    cat.items.map((i) => i.file),
    ["alpha.md"]
  );
  assert.deepEqual(
    catB.items.map((i) => i.file),
    ["beta.md"]
  );
  assert.deepEqual(cat.history, { changes: 1, discussions: 1, fileText: false });
  const past = await a("history", { ...A, query: historyMarker });
  assert.equal(past.items.length, 1);
  assert.equal(past.items[0].reason, historyMarker);
  assert.ok(!JSON.stringify(past).includes("private revision"));
  const chat = await a("history", { ...A, query: chatMarker });
  assert.equal(chat.items.length, 1);
  assert.equal(chat.items[0].group, past.items[0].group);
  const message = await a("history", { ...A, ref: chat.items[0].ref, part: "messages" });
  assert.ok(message.text.includes(chatMarker));
  await b("history", B, true);
  await a("history", { ...A, ref: past.items[0].ref, part: "before" }, true);
  rmSync(archivePath);
  await a("history", { ...A, ref: chat.items[0].ref, part: "messages" }, true);
  assert.equal((await a("history", { ...A, query: chatMarker })).items.length, 0);
  assert.equal(cat.liveContext, true);
  assert.equal(catB.liveContext, false);
  assert.equal(catB.documents.length, 0);
  assert.equal(cat.documents.length, docs.length);
  const material = (file, args = {}, denied = false) =>
    a("document", { ...A, ref: cat.documents.find((d) => d.file === file).ref, ...args }, denied);
  await b("context", B, true);
  await b("document", { ...B, ref: "d1" }, true);
  await a("document", { ...A, ref: "other.csv" }, true);
  await material("sample.pdf", { page: 0 }, true);
  assert.equal((await material("sample.pdf")).text.trim(), docMarker);
  assert.equal((await material("sample.pdf", { page: 2 })).hasText, false);
  assert.equal((await material("sample.pdf", { page: 3 })).text.trim(), "Third Page");
  await material("broken.pdf", {}, true);
  for (const file of docs.filter((f) => f.startsWith("memo.")))
    assert.ok(JSON.stringify(await material(file)).includes("Written Example"), file);
  for (const file of docs.filter((f) => f.startsWith("table."))) {
    const rows = await material(file, { sheet: 2, start: 2, column: 2, count: 1, columns: 1 });
    assert.deepEqual(rows.rows, [{ row: 2, cells: [sheetMarker] }]);
    if (file === "table.xlsx") assert.equal(rows.sheets.length, 2);
  }
  assert.deepEqual((await material("grid.csv", { start: 2 })).rows[0].cells, ["two, words", "001"]);
  const cells = { start: 2, count: 1, columns: 1, column: 2 };
  const first = await material("grid.tsv", cells);
  assert.equal(first.next, 16000);
  assert.ok((await material("grid.tsv", { ...cells, offset: first.next })).rows[0].cells[0].endsWith("tail"));
  const editor = query("[data-active-note] .cm-content") + ".cmTile.root.view";
  await js(editor + ".dispatch({selection:{anchor:2,head:7}})");
  const context = await a("context", A);
  assert.equal(context.file, "alpha.md");
  assert.equal(context.selection.text, "alpha");
  assert.equal(context.cursor.line, 1);
  assert.ok(context.text.includes(tokens.alpha));
  console.log(
    "Verified live selection, PDF pages, Word text, spreadsheets, hidden sheets, denied and malformed documents."
  );
  const note = cat.items[0],
    second = catB.items[0];
  assert.ok((await a("read", { ...A, ref: note.ref })).text.includes(tokens.alpha));
  assert.ok((await b("read", { ...B, ref: second.ref })).text.includes(tokens.beta));
  await b("edit", { ...B, ref: second.ref, version: second.version, text: "forbidden" }, true);
  await b("create", { ...B, name: "forbidden.md", text: "forbidden" }, true);
  await Promise.all([
    a("edit", { ...A, ref: note.ref, version: note.version, text: "new" }),
    b("reply", { ...B, text: "beta answer" })
  ]);
  assert.equal((await a("status", A)).proposals[0].state, "pending");
  assert.equal((await b("status", B)).proposals[0].state, "received");
  const open = async (name) => {
    const field = query("input[role=combobox]");
    await js(field + ".focus();" + field + ".select()");
    await web.insertText(name);
    await click('[role=option][data-result-id="' + name + '"]');
    await has('[data-current-file="' + name + '"]');
  };
  await open("private.md");
  assert.deepEqual(await a("context", A), { inScope: false });
  await open("sample.pdf");
  await has("canvas[data-pdf-page]");
  assert.equal((await a("context", A)).page, 1);
  await open("table.xlsx");
  await has("[data-table-preview]");
  assert.equal((await a("context", A)).sheet, 1);
  await open("alpha.md");
  await has("[data-active-note] .cm-content");
  await js(editor + ".dispatch({changes:{from:0,insert:'Fresh '}})");
  await wait(async () => (await a("context", A)).text?.startsWith("Fresh "), "updated document");
  assert.ok(!(await a("read", { ...A, ref: note.ref })).text.includes("Fresh"));
  await js(editor + ".dispatch({changes:{from:0,to:6,insert:''}})");
  await click("[data-collaboration-toggle]");
  await choose("[data-session-row]", "Second", ".click()");
  await wait(() => js("document.body.innerText.includes('beta answer')"), "second visible");
  await click("[data-access-details]");
  const rights = () => js(query("[data-grant-body]") + ".innerText");
  await wait(async () => (await rights()).includes("beta.md"), "beta grant");
  assert.ok(!(await rights()).includes("alpha.md"));
  await menus.open("[data-session-row][aria-current=false]");
  assert.ok((await rights()).includes("beta.md"));
  await menus.choose("[data-menu-access]");
  await has("details[open] [data-access-details]");
  await wait(async () => (await rights()).includes("sample.pdf"), "alpha grant");
  assert.ok(!(await rights()).includes("beta.md"));
  await click("[data-access-details]");
  await has("[data-comparison]");
  await click("[data-stop-task]");
  await click("[data-confirm-stop]");
  await wait(async () => (await sessions()).length === 1, "single revocation");
  await a("catalog", A, true);
  assert.equal((await b("catalog", B)).count, 1);
  assert.equal((await call("permissions", A.task)).ok, false);
  assert.ok(!existsSync(path.join(workspace, "forbidden.md")));
  const access = await grant({
    scope: "materials",
    folder: "",
    ids: [],
    readOnly: true,
    historyIds: [revision.id],
    historyText: true
  });
  assert.equal((await c("history", { ...access, ref: "h1", part: "after" })).text, "private revision");
  assert.equal((await c("history", { ...access, ref: "h1", part: "before" })).text, "private sample");
  await a("history", access, true);
  await c("history", access, true, "other-thread");
  await c("history", { ...access, ref: "c1", part: "messages" }, true);
  await call("stop", access.task);
  const same = { scope: "note", folder: "", ids: ["alpha.md"] };
  const [left, right] = await Promise.all([grant(same), grant(same)]);
  const propose = async (client, invitation, text) => {
    const row = (await client("catalog", invitation)).items[0];
    const offer = await client("edit", { ...invitation, text, ref: row.ref, version: row.version });
    return { task: invitation.task, id: offer.id, text };
  };
  const offers = await Promise.all([propose(a, left, "proposal A"), propose(c, right, "proposal C")]);
  const decisions = await Promise.all(offers.map((x) => decide(x.task, x.id)));
  assert.equal(decisions.filter((x) => x.ok).length, 1);
  const winner = decisions.findIndex((x) => x.ok);
  const other = offers[1 - winner];
  assert.equal((await decide(other.task, other.id)).ok, false);
  assert.equal(readFileSync(path.join(workspace, "alpha.md"), "utf8"), offers[winner].text);
  const remaining = 8 - (await sessions()).length;
  const more = await Promise.all(Array.from({ length: remaining }, () => grant({ ...same, readOnly: true })));
  assert.equal((await sessions()).length, 8);
  assert.equal((await call("start", same)).ok, false);
  await Promise.all(more.map((x) => call("stop", x.task)));
  assert.equal((await b("catalog", B)).count, 1);
  console.log(
    "Verified scoped history, deletion, separate file grants, concurrent same-file conflict protection and the eight-session limit."
  );
  console.log(
    "Passed simultaneous approvals, denial, read-only, isolation across connections and threads, review switching and revocation."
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
setTimeout(() => finish(new Error("Parallel smoke timeout")), live ? 240000 : 70000).unref();
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.once("browser-window-created", (_, win) => {
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.setOpacity(0);
  win.setSize(1000, 620);
  win.webContents.once("did-finish-load", () => exercise(win).then(() => finish(), finish));
});
await import("../apps/desktop/out/main/index.js");

async function runLive(approve, sessions) {
  const names = ["alpha", "beta"];
  const runs = names.map((name) => {
    const cwd = path.join(root, "client-" + name);
    mkdirSync(cwd);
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
      "This is a controlled Zhiyuan integration test using synthetic data only. Use only the zhiyuan_notes MCP tools. Call zhiyuan_request once with goal exactly '" +
        name +
        "', then call zhiyuan_wait with the ticket until approved. Call zhiyuan_catalog then zhiyuan_read on the only shared note. " +
        (name === "alpha"
          ? "Call zhiyuan_context to verify the active note and zhiyuan_document to read page 1 of the PDF. Also call zhiyuan_history with your task key to find the random code in the only reason field and include it in the reply."
          : "Call zhiyuan_document to read sheet 2, row 2 column 2 of the shared spreadsheet. Also read the shared Word file using zhiyuan_document and include its random code after Written Example.") +
        " Send all requested exact random codes (including the second paragraph of the note and the document) through zhiyuan_reply, not in chat. Do not write files or use shell. Finish with DONE. Do not disclose task keys or tickets."
    );
    const events = [];
    // Check the tool responses themselves. A model might simply omit leaked
    // information from its final reply. Never write raw responses or keys to logs.
    const seen = new Set();
    const markers = [
      tokens.alpha,
      tokens.beta,
      docMarker,
      sheetMarker,
      wordMarker,
      historyMarker,
      chatMarker,
      "private revision",
      "private sample"
    ];
    let error = "";
    client.stderr.on("data", (buf) => {
      if (error.length < 1500) error += buf;
    });
    const result = new Promise((resolve) => {
      client.once("close", (code) => resolve({ code, events, error, seen }));
      client.once("error", (e) => resolve({ code: 1, error: e.message, events }));
    });
    createInterface({ input: client.stdout }).on("line", (line) => {
      try {
        const ev = JSON.parse(line);
        if (ev.type === "item.completed" && ev.item?.type === "mcp_tool_call") {
          const body = JSON.stringify(ev.item.result ?? null);
          for (const marker of markers) if (body.includes(marker)) seen.add(marker);
          if (ev.item.status === "completed") events.push(ev.item.tool);
          else
            console.log(
              "Client reported a tool failure",
              String(ev.item.error?.message ?? "")
                .replace(/[a-f0-9]{40,}/gi, "[key]")
                .slice(0, 100)
            );
          console.log(name, ev.item.tool, ev.item.status);
        } else if (ev.type === "error" || ev.type === "turn.failed")
          error = ev.message ?? ev.error?.message ?? "turn failed";
      } catch {
        /* ignore non-JSON diagnostics */
      }
    });
    return result;
  });
  await Promise.race([
    Promise.all(runs).then((out) => {
      throw new Error(
        "Clients exited before both approvals " + out.map((r) => r.code + " " + r.error.slice(-180)).join(" ")
      );
    }),
    (async () => {
      for (const name of names) await approve(name, name);
    })()
  ]);
  const results = await Promise.all(runs);
  const active = await sessions();
  assert.equal(active.length, 2);
  const independent = await client();
  for (const [i, { code, events, seen }] of results.entries()) {
    assert.equal(code, 0);
    const expected = i === 0 ? [tokens.alpha, docMarker, historyMarker] : [tokens.beta, sheetMarker, wordMarker];
    assert.ok(
      expected.every((x) => seen.has(x)) && seen.size === expected.length,
      "Unexpected scope in tool responses"
    );
    for (const method of [
      "request",
      "wait",
      "catalog",
      "read",
      "document",
      ...(i === 0 ? ["context", "history"] : []),
      "reply"
    ])
      assert.ok(events.includes("zhiyuan_" + method), method);
    const { task, proposals: replies } = active.find((s) => s.goal === names[i]);
    await independent("catalog", { task }, true);
    await independent("reply", { task, text: "wrong connection" }, true);
    assert.ok(replies.some((r) => r.kind === "reply" && r.replacement.includes(tokens[names[i]])));
    assert.equal(JSON.stringify(replies).includes(wordMarker), i === 1);
    assert.equal(JSON.stringify(replies).includes(historyMarker), i === 0);
    assert.ok(JSON.stringify(replies).includes(i === 0 ? docMarker : sheetMarker));
    assert.ok(!JSON.stringify(replies).includes(i === 1 ? docMarker : sheetMarker));
    assert.ok(!JSON.stringify(replies).includes(tokens[names[1 - i]]));
  }
  assert.equal(copied, false);
  console.log(
    "Independent tool responses and replies verified for both live clients. A third connection could not reuse either grant."
  );
}
