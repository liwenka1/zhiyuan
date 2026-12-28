import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Only for fresh, isolated smoke profiles. Keep the previous installation
// separate from the current bundle so a missing startup check cannot pass.
export function seedConnection(root) {
  const config = path.join(root, ".codex", "config.toml");
  const skill = path.join(root, ".agents", "skills", "zhiyuan-notes");
  const oldText = "Outdated skill";
  mkdirSync(skill, { recursive: true });
  mkdirSync(path.dirname(config));
  writeFileSync(path.join(skill, "SKILL.md"), oldText);
  writeFileSync(
    path.join(skill, ".zhiyuan-managed.json"),
    JSON.stringify({
      name: "zhiyuan-notes",
      version: "1.1.0",
      hash: createHash("sha256").update(oldText).digest("hex")
    })
  );
  writeFileSync(
    config,
    [
      "# Preserve this setting",
      "check_for_update_on_startup = false",
      "",
      "# Managed by Zhiyuan (zhiyuan-notes)",
      "[mcp_servers.zhiyuan_notes]",
      "command = " + JSON.stringify(path.join(root, "previous", path.basename(process.execPath))),
      "args = [" + JSON.stringify(path.join(root, "previous", "scripts", "zhiyuan.mjs")) + ', "mcp"]',
      "",
      "[mcp_servers.zhiyuan_notes.env]",
      'ELECTRON_RUN_AS_NODE = "1"',
      'ZHIYUAN_NOTES_ADAPTER = "desktop-v1"',
      ""
    ].join("\n")
  );
  return {
    config,
    verify(bundle, executable) {
      const content = readFileSync(config, "utf8");
      assert.ok(content.includes("command = " + JSON.stringify(executable)));
      assert.ok(content.includes(JSON.stringify(path.join(bundle, "scripts", "zhiyuan.mjs"))));
      assert.ok(content.startsWith("# Preserve this setting\ncheck_for_update_on_startup = false\n"));
      assert.deepEqual(readFileSync(path.join(skill, "SKILL.md")), readFileSync(path.join(bundle, "SKILL.md")));
      const version = JSON.parse(readFileSync(path.join(bundle, "package.json"), "utf8")).version;
      assert.equal(JSON.parse(readFileSync(path.join(skill, ".zhiyuan-managed.json"), "utf8")).version, version);
    }
  };
}
