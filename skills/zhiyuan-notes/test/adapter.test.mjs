import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const adapter = fileURLToPath(new URL("../scripts/zhiyuan.mjs", import.meta.url));
const metadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
test("standalone adapter and skill agree on the local tools", () => {
  const input =
    [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
      { id: 3, method: "tools/call", params: { name: "zhiyuan_accept", arguments: {} } }
    ]
      .map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }))
      .join("\n") + "\n";
  const processResult = spawnSync(process.execPath, [adapter, "mcp"], { input, encoding: "utf8", timeout: 5000 });
  assert.equal(processResult.status, 0, processResult.stderr);
  const [init, list, blocked] = processResult.stdout
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s).result);
  assert.equal(init.serverInfo.version, metadata.version);
  const skill = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
  assert.deepEqual(
    list.tools
      .filter((t) => !t.annotations.readOnlyHint)
      .map((t) => t.name)
      .sort(),
    ["zhiyuan_create", "zhiyuan_draft", "zhiyuan_edit", "zhiyuan_reply", "zhiyuan_request", "zhiyuan_suggest_memory"]
  );
  assert.equal(list.tools.length, 16);
  for (const { name, inputSchema } of list.tools) {
    assert.ok(skill.includes(name));
    assert.equal(inputSchema.required.includes("task"), !["zhiyuan_request", "zhiyuan_wait"].includes(name));
  }
  assert.equal(blocked.isError, true);
});

test("a direct knowledge job exposes only its temporary reader and never prints its capability", () => {
  const capability = "5".repeat(48);
  const input =
    [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { id: 2, method: "tools/list" },
      {
        id: 3,
        method: "tools/call",
        params: { name: "zhiyuan_create", arguments: { name: "test.md", text: "not authorized" } }
      },
      { id: 4, method: "tools/call", params: { name: "zhiyuan_knowledge", arguments: { query: "other topics" } } }
    ]
      .map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }))
      .join("\n") + "\n";
  const r = spawnSync(process.execPath, [adapter, "knowledge-reader"], {
    input,
    env: { ...process.env, ZHIYUAN_WIKI_TASK: capability },
    encoding: "utf8",
    timeout: 5000
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes(capability));
  const [, list, write, other] = r.stdout
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s).result);
  assert.deepEqual(
    list.tools.map((t) => t.name),
    ["zhiyuan_wiki_read"]
  );
  const read = list.tools[0];
  assert.equal(read.annotations.readOnlyHint, true);
  assert.deepEqual(read.inputSchema.required, ["ref"]);
  assert.deepEqual(Object.keys(read.inputSchema.properties).sort(), ["offset", "ref"]);
  assert.ok(write.isError && other.isError);
});
