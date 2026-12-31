import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CodexConnection, ConnectionAction } from "@shared/collaboration";
import { inspectConfig, registerConfig } from "./connection-config";

export interface ConnectionPaths {
  codexHome: string;
  home: string;
  bundle: string;
  executable: string;
}

const name = "zhiyuan-notes";
const manifest = ".zhiyuan-managed.json";
const tools = [
  "request",
  "suggest_memory",
  "wait",
  "context",
  "document",
  "history",
  "knowledge",
  "catalog",
  "read",
  "inspect",
  "search",
  "edit",
  "draft",
  "create",
  "reply",
  "status"
];
const stat = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false });
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
function read(file: string) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error("Not a regular configuration file");
  return new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
}

async function testAdapter(executable: string, script: string, version: string): Promise<boolean> {
  // Only launch the bundled adapter. Never execute commands read from a user's TOML file.
  return new Promise((resolve) => {
    const child = spawn(executable, [script, "mcp"], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ZHIYUAN_NOTES_ADAPTER: "desktop-v1" }
    });
    let stdout = "";
    const timeout = setTimeout(() => {
      child.kill();
      finish(false);
    }, 8000);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      resolve(ok);
    }
    child.once("error", () => finish(false));
    child.stdin.on("error", () => {
      child.kill();
      finish(false);
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > 128000) {
        child.kill();
        finish(false);
      }
    });
    child.once("close", (code) => {
      try {
        const [init, list] = stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        const info = init.result.serverInfo;
        const found = new Set(list.result.tools.map((tool: { name: string }) => tool.name));
        finish(
          code === 0 &&
            init.id === 1 &&
            list.id === 2 &&
            info.name === name &&
            info.version === version &&
            found.size === tools.length &&
            tools.every((method) => found.has("zhiyuan_" + method))
        );
      } catch {
        finish(false);
      }
    });
    const messages = [
      {
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", clientInfo: { name: "Zhiyuan", version }, capabilities: {} }
      },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list", params: {} }
    ];
    child.stdin.end(messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n");
  });
}

type SkillState = { kind: "none" | "foreign" } | { kind: "managed"; text: string | null; version: string };
function inspectSkill(folder: string): SkillState {
  const info = stat(folder);
  if (!info) return { kind: "none" };
  if (!info.isDirectory() || fs.readdirSync(folder).some((file) => !["SKILL.md", manifest].includes(file)))
    return { kind: "foreign" };
  const stamp = read(path.join(folder, manifest));
  if (!stamp) return { kind: "foreign" };
  const data = JSON.parse(stamp);
  const text = read(path.join(folder, "SKILL.md"));
  if (data.name !== name || typeof data.version !== "string" || (text !== null && digest(text) !== data.hash))
    return { kind: "foreign" };
  return { kind: "managed", text, version: data.version };
}

function removeManaged(folder: string) {
  for (const file of ["SKILL.md", manifest]) {
    const target = path.join(folder, file);
    if (stat(target)) fs.unlinkSync(target);
  }
  fs.rmdirSync(folder);
}

function inspect(paths: ConnectionPaths) {
  const { codexHome, home, bundle, executable } = paths;
  const config = path.join(codexHome, "config.toml");
  const folder = path.join(home, ".agents", "skills", name);
  const script = path.join(bundle, "scripts", "zhiyuan.mjs");
  const skillText = read(path.join(bundle, "SKILL.md"));
  const version = JSON.parse(read(path.join(bundle, "package.json")) ?? "{}").version;
  if (typeof version !== "string" || !skillText || !stat(script)?.isFile()) throw new Error("Missing adapter");
  const content = read(config);
  const server = inspectConfig(content ?? "", executable, script);
  const skill = inspectSkill(folder);
  const skillCurrent = skill.kind === "managed" && skill.version === version && skill.text === skillText;
  let state: Exclude<CodexConnection["state"], "repair"> | "outdated";
  if (
    server.state === "foreign" ||
    skill.kind === "foreign" ||
    stat(path.join(codexHome, "skills", name)) ||
    (skill.kind === "managed" && skill.version.localeCompare(version, "en", { numeric: true }) > 0)
  )
    state = "conflict";
  // The skill is shared across profiles. Only a managed entry in this CODEX_HOME
  // proves that the user has connected this profile.
  else if (server.state === "none") state = fs.existsSync(codexHome) ? "available" : "missing";
  else if (server.state === "current" && skillCurrent) state = "connected";
  else state = "outdated";
  return { state, config, content, server, folder, skill, script, skillText, version, skillCurrent };
}

// Prepare both sides first. Switch the skill with a same-directory rename and
// roll it back if publishing the config fails or another app edited it.
function apply(paths: ConnectionPaths, current: ReturnType<typeof inspect>, disconnect: boolean) {
  const { config, content, server, folder, skill, script, skillText, version } = current;
  const next = disconnect
    ? server.clean
    : server.state === "current"
      ? content
      : registerConfig(server.clean, paths.executable, script);
  const token = randomUUID();
  const temp = config + "." + token + ".tmp";
  const backup = path.join(path.dirname(folder), "." + name + "-" + token + ".previous");
  const stage = path.join(path.dirname(folder), "." + name + "-" + token + ".pending");
  let staged = false,
    backed = false,
    installed = false,
    wrote = false;
  fs.mkdirSync(path.dirname(config), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
  try {
    if (!disconnect && !current.skillCurrent) {
      fs.mkdirSync(stage, { mode: 0o700 });
      staged = true;
      fs.writeFileSync(path.join(stage, "SKILL.md"), skillText, { mode: 0o600, flag: "wx" });
      fs.writeFileSync(path.join(stage, manifest), JSON.stringify({ name, version, hash: digest(skillText) }), {
        mode: 0o600,
        flag: "wx"
      });
    }
    if (next !== null && next !== (content ?? "")) {
      const fd = fs.openSync(temp, "wx", 0o600);
      wrote = true;
      try {
        fs.writeFileSync(fd, next);
      } finally {
        fs.closeSync(fd);
      }
    }
    const checked = inspect(paths);
    if (!isDeepStrictEqual(checked, { ...current, state: current.state === "missing" ? "available" : current.state }))
      throw new Error("Configuration changed");
    if ((staged || disconnect) && skill.kind === "managed") {
      fs.renameSync(folder, backup);
      backed = true;
    }
    if (staged) {
      fs.renameSync(stage, folder);
      staged = false;
      installed = true;
    }
    if (wrote) {
      if (read(config) !== content) throw new Error("Configuration changed");
      fs.renameSync(temp, config);
      wrote = false;
    }
  } catch (error) {
    if (installed) removeManaged(folder);
    if (backed) fs.renameSync(backup, folder);
    throw error;
  } finally {
    if (wrote) fs.unlinkSync(temp);
    if (staged) removeManaged(stage);
  }
  if (backed) removeManaged(backup);
}

// One queue per application. A window opened during startup waits for the same
// check as every other window, and disconnect cannot race a pending installation.
export function createConnectionManager(paths: ConnectionPaths, onChange: () => void) {
  let pending = Promise.resolve();
  let updateFailed = false;

  async function run(action: ConnectionAction): Promise<CodexConnection> {
    const current = inspect(paths);
    const { state, version } = current;
    if (state !== "outdated") updateFailed = false;
    if (state === "conflict") return { state, version };

    if (action === "disconnect" && (state === "connected" || state === "outdated")) {
      apply(paths, current, true);
      updateFailed = false;
      onChange();
      return { state: "available", version };
    }

    if (state === "outdated") {
      // Focus events and repeated status reads must not retry a failed update.
      if (updateFailed && action !== "repair") return { state: "repair", version };
      try {
        if (await testAdapter(paths.executable, current.script, version)) apply(paths, current, false);
      } catch {
        // The installer rolls back on failure. Recheck ownership in case another
        // process edited the configuration while the self-test was running.
      }
      const after = inspect(paths);
      updateFailed = after.state === "outdated";
      onChange();
      if (after.state === "outdated") return { state: "repair", version, tested: false };
      return { state: after.state, version: after.version, tested: after.state === "connected" };
    }

    if (action === "test" && state === "connected")
      return { state, version, tested: await testAdapter(paths.executable, current.script, version) };
    if (action === "connect" && (state === "missing" || state === "available")) {
      if (!(await testAdapter(paths.executable, current.script, version))) return { state, version, tested: false };
      apply(paths, current, false);
      onChange();
      return { state: "connected", version, tested: true };
    }
    return { state, version };
  }

  return (action: ConnectionAction) => {
    const result = pending.then(() => run(action)).catch((): CodexConnection => ({ state: "invalid" }));
    pending = result.then(() => {});
    return result;
  };
}
