import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parse } from "smol-toml";
import { createConnectionManager, type ConnectionPaths } from "../../apps/desktop/src/main/collaboration/connection";
import { inspectConfig, registerConfig } from "../../apps/desktop/src/main/collaboration/connection-config";

let home: string, config: string, folder: string, paths: ConnectionPaths;
let operate: ReturnType<typeof createConnectionManager>;
const script = path.resolve("skills/zhiyuan-notes/scripts/zhiyuan.mjs");
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "zhiyuan-test-"));
  paths = {
    home,
    codexHome: path.join(home, "custom codex"),
    bundle: path.dirname(path.dirname(script)),
    executable: process.execPath
  };
  config = path.join(paths.codexHome, "config.toml");
  folder = path.join(home, ".agents", "skills", "zhiyuan-notes");
  operate = createConnectionManager(paths, vi.fn());
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});
function setup(text: string) {
  fs.mkdirSync(paths.codexHome, { recursive: true });
  fs.writeFileSync(config, text);
}
const original = '# Personal configuration\nmodel = "example"\n\n[mcp_servers.personal]\ncommand = "untouched"\n';
function installedSkill(version = "1.0.0", text = "Earlier skill") {
  const hash = createHash("sha256").update(text).digest("hex");
  fs.writeFileSync(path.join(folder, "SKILL.md"), text);
  fs.writeFileSync(
    path.join(folder, ".zhiyuan-managed.json"),
    JSON.stringify({ name: "zhiyuan-notes", version, hash })
  );
}
it.each(["", original, original.trimEnd(), original.replaceAll("\n", "\r\n")])(
  "only changes its own TOML section %#",
  (initial) => {
    const command = "C:\\Program Files\\纸鸢\\app.exe";
    const next = registerConfig(initial, command, script);
    expect(inspectConfig(next, command, script)).toMatchObject({ state: "current", clean: initial });
    expect(inspectConfig(next, "D:\\Moved\\app.exe", script)).toMatchObject({ state: "outdated", clean: initial });
    expect(parse(next).mcp_servers).toMatchObject({ zhiyuan_notes: { command, args: [script, "mcp"] } });
  }
);
it("leaves appended servers on a new line when the original file lacked one", () => {
  const initial = original.trimEnd();
  const next = registerConfig(initial, process.execPath, script);
  expect(inspectConfig(next.trimEnd(), process.execPath, script).clean).toEqual(initial);
  const added = '[mcp_servers.other]\ncommand = "other"\n';
  expect(inspectConfig(next + added, process.execPath, script).clean).toEqual(initial + "\n" + added);
});
it("setup uses a bundled runtime, is idempotent, self-tests and disconnects cleanly", async () => {
  expect((await operate("status")).state).toBe("missing");
  expect(fs.existsSync(config)).toBe(false);
  expect(await operate("connect")).toMatchObject({ state: "connected", tested: true });
  expect(fs.lstatSync(folder).isSymbolicLink()).toBe(false);
  const first = fs.readFileSync(config, "utf8");
  expect(first).toContain("ELECTRON_RUN_AS_NODE");
  expect((await operate("connect")).state).toBe("connected");
  expect(fs.readFileSync(config, "utf8")).toBe(first);
  expect(await operate("test")).toMatchObject({ state: "connected", tested: true });
  expect((await operate("disconnect")).state).toBe("available");
  expect(fs.existsSync(folder)).toBe(false);
  expect(fs.readFileSync(config, "utf8")).toBe("");
});
it("updates moved installations and missing skills automatically, leaving unchanged components alone", async () => {
  setup(original);
  expect((await operate("status")).state).toBe("available");
  await operate("connect");
  const skill = path.join(folder, "SKILL.md");
  const before = fs.statSync(skill);
  const moved = path.join(home, "移动 后的安装目录");
  fs.cpSync(paths.bundle, moved, { recursive: true });
  paths.bundle = moved;
  expect(await operate("status")).toMatchObject({ state: "connected", tested: true });
  expect(fs.statSync(skill).ino).toBe(before.ino);
  expect(fs.readFileSync(config, "utf8")).toContain("移动 后的安装目录");
  fs.unlinkSync(skill);
  expect(await operate("status")).toMatchObject({ state: "connected", tested: true });
  expect(fs.readFileSync(skill, "utf8")).toContain("zhiyuan-notes");
  fs.rmSync(folder, { recursive: true });
  expect(await operate("test")).toMatchObject({ state: "connected", tested: true });
  expect(fs.readFileSync(skill, "utf8")).toContain("zhiyuan-notes");
  await operate("disconnect");
  expect(fs.readFileSync(config, "utf8")).toEqual(original);
});
it("does nothing at startup for new profiles, disconnected profiles or other configuration directories", async () => {
  expect(await operate("status")).toMatchObject({ state: "missing" });
  expect(fs.existsSync(paths.codexHome)).toBe(false);
  expect(fs.existsSync(folder)).toBe(false);
  setup(original);
  expect(await operate("status")).toMatchObject({ state: "available" });
  expect(fs.readFileSync(config, "utf8")).toBe(original);
  await operate("connect");
  installedSkill();
  const alternate = { ...paths, codexHome: path.join(home, "another profile") };
  const check = createConnectionManager(alternate, vi.fn());
  expect(await check("status")).toMatchObject({ state: "missing" });
  expect(fs.existsSync(alternate.codexHome)).toBe(false);
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("Earlier skill");
  await operate("disconnect");
  expect(await operate("status")).toMatchObject({ state: "available" });
  expect(fs.existsSync(folder)).toBe(false);
  expect(fs.readFileSync(config, "utf8")).toBe(original);
});
it("performs a single update for simultaneous startup and window checks without rewriting the configuration", async () => {
  setup(original);
  await operate("connect");
  installedSkill();
  fs.appendFileSync(config, '\n[mcp_servers.additional]\ncommand = "other"\n');
  const unchanged = fs.readFileSync(config, "utf8");
  const notify = vi.fn();
  const check = createConnectionManager(paths, notify);
  const write = vi.spyOn(fs, "writeFileSync");
  const results = await Promise.all([check("status"), check("status"), check("status")]);
  expect(results.map((r) => r.state)).toEqual(["connected", "connected", "connected"]);
  expect(results.filter((r) => r.tested)).toHaveLength(1);
  expect(notify).toHaveBeenCalledOnce();
  expect(fs.readFileSync(config, "utf8")).toBe(unchanged);
  expect(fs.readFileSync(path.join(folder, "SKILL.md"))).toEqual(fs.readFileSync(path.join(paths.bundle, "SKILL.md")));
  expect(write).toHaveBeenCalledTimes(2);
  write.mockClear();
  expect((await check("status")).tested).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});
it("only offers repair after a failed self-test and does not retry on focus or concurrent checks", async () => {
  await operate("connect");
  installedSkill();
  const before = fs.readFileSync(config, "utf8");
  const notify = vi.fn();
  const check = createConnectionManager(paths, notify);
  paths.executable = path.join(home, "absent", path.basename(process.execPath));
  const first = await Promise.all([check("status"), check("status")]);
  expect(first.map((r) => r.state)).toEqual(["repair", "repair"]);
  expect(first[0].tested).toBe(false);
  expect(notify).toHaveBeenCalledOnce();
  paths.executable = process.execPath;
  expect((await check("status")).state).toBe("repair");
  expect(fs.readFileSync(config, "utf8")).toBe(before);
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("Earlier skill");
  expect(await check("repair")).toMatchObject({ state: "connected", tested: true });
  expect(notify).toHaveBeenCalledTimes(2);
  expect((await check("status")).state).toBe("connected");
});
it("rolls back a failed update and retries automatically at the next startup", async () => {
  await operate("connect");
  installedSkill();
  const before = fs.readFileSync(config, "utf8");
  const moved = path.join(home, "Updated");
  fs.cpSync(paths.bundle, moved, { recursive: true });
  paths.bundle = moved;
  const rename = fs.renameSync;
  const block = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === config) throw new Error("Simulated write error");
    rename(from, to);
  });
  expect((await operate("status")).state).toBe("repair");
  expect(fs.readFileSync(config, "utf8")).toBe(before);
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("Earlier skill");
  expect(fs.readdirSync(path.dirname(folder))).toEqual(["zhiyuan-notes"]);
  expect(fs.readdirSync(paths.codexHome)).toEqual(["config.toml"]);
  block.mockRestore();
  const restart = createConnectionManager(paths, vi.fn());
  expect(await restart("status")).toMatchObject({ state: "connected", tested: true });
  expect(fs.readFileSync(config, "utf8")).toContain(moved);
});
it("honors disconnect during a background update, including later status checks", async () => {
  setup(original);
  await operate("connect");
  installedSkill();
  const results = await Promise.all([operate("status"), operate("disconnect"), operate("status")]);
  expect(results.map((r) => r.state)).toEqual(["connected", "available", "available"]);
  expect(fs.readFileSync(config, "utf8")).toBe(original);
  expect(fs.existsSync(folder)).toBe(false);
});
it("keeps custom launch commands and scripts even when the managed marker remains", async () => {
  await operate("connect");
  installedSkill();
  const before = fs.readFileSync(config, "utf8");
  for (const edited of [
    before.replace(JSON.stringify(process.execPath), '"custom-wrapper"'),
    before.replace(JSON.stringify(script), '"custom-script.mjs"')
  ]) {
    fs.writeFileSync(config, edited);
    expect((await operate("status")).state).toBe("conflict");
    expect(fs.readFileSync(config, "utf8")).toBe(edited);
    expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("Earlier skill");
  }
});
it("never takes ownership of an unmarked service, downgrades a skill or overwrites concurrent edits", async () => {
  await operate("connect");
  const current = fs.readFileSync(config, "utf8");
  installedSkill();
  const unmarked = current.replace(/^# Managed by .*\n/m, "");
  fs.writeFileSync(config, unmarked);
  expect((await operate("status")).state).toBe("conflict");
  expect(fs.readFileSync(config, "utf8")).toBe(unmarked);
  fs.writeFileSync(config, current);
  installedSkill("11.0.0", "Newer skill");
  expect((await operate("status")).state).toBe("conflict");
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("Newer skill");
  installedSkill();
  const pending = operate("status");
  await Promise.resolve();
  fs.writeFileSync(path.join(folder, "SKILL.md"), "My manual changes");
  expect((await pending).state).toBe("conflict");
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("My manual changes");
  expect(fs.readFileSync(config, "utf8")).toBe(current);
});
it("refuses to remove or replace customized files", async () => {
  setup(original);
  await operate("connect");
  const file = path.join(folder, "SKILL.md");
  fs.writeFileSync(file, "my custom notes");
  const current = fs.readFileSync(config, "utf8");
  for (const action of ["connect", "repair", "disconnect"] as const) {
    expect((await operate(action)).state).toBe("conflict");
    expect(fs.readFileSync(config, "utf8")).toBe(current);
    expect(fs.readFileSync(file, "utf8")).toBe("my custom notes");
  }
});
it.each([
  "invalid = [",
  "[mcp_servers.zhiyuan_notes]\ncommand = 'private'\n",
  "[mcp_servers.zhiyuan_notes]\ncommand = 'a'\ncustom = true\n"
])("leaves malformed or foreign configuration unchanged %#", async (text) => {
  setup(text);
  for (const action of ["connect", "repair", "disconnect"] as const) {
    expect(["invalid", "conflict"]).toContain((await operate(action)).state);
    expect(fs.readFileSync(config, "utf8")).toBe(text);
    expect(fs.existsSync(folder)).toBe(false);
  }
});
it("does not take ownership of a manually linked skill", async () => {
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  fs.symlinkSync(paths.bundle, folder, "junction");
  setup(original);
  for (const action of ["connect", "repair", "disconnect"] as const) {
    expect((await operate(action)).state).toBe("conflict");
  }
  expect(fs.lstatSync(folder).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(config, "utf8")).toBe(original);
});
it("keeps user-modified server options and the original skill on disconnect", async () => {
  setup(original);
  await operate("connect");
  const customized = fs
    .readFileSync(config, "utf8")
    .replace("[mcp_servers.zhiyuan_notes]", "[mcp_servers.zhiyuan_notes]\nenabled = false");
  fs.writeFileSync(config, customized);
  expect((await operate("disconnect")).state).toBe("conflict");
  expect(fs.readFileSync(config, "utf8")).toBe(customized);
  expect(fs.existsSync(path.join(folder, "SKILL.md"))).toBe(true);
});
it("does not write if a fresh tool check fails", async () => {
  setup(original);
  paths.executable = path.join(home, "absent");
  expect((await operate("connect")).tested).toBe(false);
  expect(fs.readFileSync(config, "utf8")).toBe(original);
  expect(fs.existsSync(folder)).toBe(false);
});
it("does not clobber concurrent changes during a tool check", async () => {
  setup(original);
  const pending = operate("connect");
  await Promise.resolve();
  fs.appendFileSync(config, "# external\n");
  expect((await pending).state).toBe("invalid");
  expect(fs.readFileSync(config, "utf8")).toBe(original + "# external\n");
  expect(fs.existsSync(folder)).toBe(false);
});
it("rolls back the skill if the final config rename fails", async () => {
  setup(original);
  const rename = fs.renameSync;
  vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === config) throw new Error("Simulated write error");
    rename(from, to);
  });
  expect((await operate("connect")).state).toBe("invalid");
  expect(fs.readFileSync(config, "utf8")).toBe(original);
  expect(fs.existsSync(folder)).toBe(false);
});
