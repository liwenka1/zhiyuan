import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const source = realpathSync(fileURLToPath(new URL("../skills/zhiyuan-notes", import.meta.url)));
const cli = join(source, "scripts", "zhiyuan.mjs");
const skill = join(homedir(), ".agents", "skills", "zhiyuan-notes");
const links = [[skill, source]];
if (process.platform !== "win32") links.push([join(homedir(), ".local", "bin", "zhiyuan"), cli]);
const name = "zhiyuan_notes";
const command = process.platform === "win32" ? "codex.cmd" : "codex";
const codex = (...args) => execFileSync(command, args, { encoding: "utf8", shell: process.platform === "win32" });
const current = JSON.parse(codex("mcp", "list", "--json")).find((s) => s.name === name);
if (current && (current.transport?.args?.[0] !== cli || current.transport?.args?.[1] !== "mcp"))
  throw new Error("Another adapter owns this MCP name");
for (const [target, expected] of links) {
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat && (!stat.isSymbolicLink() || resolve(dirname(target), readlinkSync(target)) !== expected))
    throw new Error("An unrelated installation exists at " + target);
}
if (process.argv.includes("--remove")) {
  if (current) codex("mcp", "remove", name);
  for (const [target] of links) if (lstatSync(target, { throwIfNoEntry: false })) unlinkSync(target);
  console.log("Removed Zhiyuan integration.");
} else {
  for (const [target, expected] of links) {
    mkdirSync(dirname(target), { recursive: true });
    if (!existsSync(target)) symlinkSync(expected, target, expected === source ? "junction" : "file");
  }
  if (!current) codex("mcp", "add", name, "--", process.execPath, cli, "mcp");
  console.log("Installed Zhiyuan skill and local MCP tools. Start a fresh Codex thread.");
}
