import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parse } from "smol-toml";
import { manageConnection, type ConnectionPaths } from "../../apps/desktop/src/main/collaboration/connection";
import { inspectConfig, registerConfig } from "../../apps/desktop/src/main/collaboration/connection-config";
import type { ConnectionAction } from "@shared/collaboration";

let home: string, config: string, folder: string, paths: ConnectionPaths;
const operate = (action: ConnectionAction) => manageConnection(paths, action);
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
it.each(["", original, original.trimEnd(), original.replaceAll("\n", "\r\n")])(
  "only changes its own TOML section %#",
  (initial) => {
    const command = "C:\\Program Files\\纸鸢\\app.exe";
    const next = registerConfig(initial, command, script);
    expect(inspectConfig(next, command, script)).toMatchObject({ state: "current", clean: initial });
    expect(inspectConfig(next, "moved", script)).toMatchObject({ state: "outdated", clean: initial });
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
it("repairs moved installations and missing skills, without changing unrelated values", async () => {
  setup(original);
  expect((await operate("status")).state).toBe("available");
  await operate("connect");
  const moved = path.join(home, "移动 后的安装目录");
  fs.cpSync(paths.bundle, moved, { recursive: true });
  paths.bundle = moved;
  expect((await operate("status")).state).toBe("repair");
  expect((await operate("repair")).state).toBe("connected");
  expect(fs.readFileSync(config, "utf8")).toContain("移动 后的安装目录");
  fs.unlinkSync(path.join(folder, "SKILL.md"));
  expect((await operate("status")).state).toBe("repair");
  await operate("repair");
  expect(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8")).toContain("zhiyuan-notes");
  await operate("disconnect");
  expect(fs.readFileSync(config, "utf8")).toEqual(original);
});
it("migrates only a matching legacy link and leaves its source intact", async () => {
  const base = path.dirname(path.dirname(script));
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  fs.symlinkSync(base, folder, "junction");
  setup(
    original +
      "[mcp_servers.zhiyuan_notes]\ncommand = " +
      JSON.stringify(process.execPath) +
      "\nargs = [" +
      JSON.stringify(script) +
      ', "mcp"]\n'
  );
  expect((await operate("status")).state).toBe("legacy");
  expect((await operate("repair")).state).toBe("connected");
  expect(fs.lstatSync(folder).isSymbolicLink()).toBe(false);
  expect(fs.existsSync(script)).toBe(true);
  await operate("disconnect");
  expect(fs.readFileSync(config, "utf8")).toBe(original);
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
it("will not replace an unrelated skill link paired with a legacy service", async () => {
  const other = path.join(home, "my-skill");
  fs.mkdirSync(other);
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  fs.symlinkSync(other, folder, "junction");
  const contents =
    original + '[mcp_servers.zhiyuan_notes]\ncommand = "node"\nargs = [' + JSON.stringify(script) + ', "mcp"]\n';
  setup(contents);
  expect((await operate("repair")).state).toBe("conflict");
  expect((await operate("disconnect")).state).toBe("conflict");
  expect(fs.lstatSync(folder).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(config, "utf8")).toBe(contents);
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
