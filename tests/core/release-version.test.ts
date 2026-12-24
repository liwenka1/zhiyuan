import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const script = resolve("scripts/resolve-release-version.mjs");

function run(current: string, input?: string, tag?: string) {
  const cwd = mkdtempSync(join(tmpdir(), "zhiyuan-release-"));
  try {
    const file = join(cwd, "apps/desktop/package.json");
    const output = join(cwd, "outputs");
    const pkg = JSON.stringify({ version: current });
    mkdirSync(join(cwd, "apps/desktop"), { recursive: true });
    writeFileSync(file, pkg);
    const { status, stderr } = spawnSync(process.execPath, [script], {
      cwd,
      encoding: "utf8",
      env: {
        GITHUB_EVENT_NAME: tag === undefined ? "workflow_dispatch" : "push",
        GITHUB_REF_NAME: tag ?? "main",
        INPUT_VERSION: input,
        GITHUB_OUTPUT: output
      }
    });
    expect(readFileSync(file, "utf8")).toBe(pkg);
    return { status, stderr, output: existsSync(output) ? readFileSync(output, "utf8") : "" };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it.each([
  ["0.1.6", undefined, "0.1.7"],
  ["0.1.9", "", "0.1.10"],
  ["1.2.99", "  ", "1.2.100"],
  ["0.2.0-beta.1", "", "0.2.0"]
])("automatically resolves %s with input %j to %s", (current, input, version) => {
  const result = run(current, input);
  expect(result.status, result.stderr).toBe(0);
  expect(result.output).toBe(`version=${version}\ntag=v${version}\nautomatic=true\n`);
});

it.each([
  ["0.1.6", "0.1.6"],
  ["  v0.2.0  ", "0.2.0"],
  ["1.0.0-beta.1", "1.0.0-beta.1"]
])("honors explicitly requested version %s", (input, version) => {
  const result = run("0.1.6", input);
  expect(result.status, result.stderr).toBe(0);
  expect(result.output).toBe(`version=${version}\ntag=v${version}\nautomatic=false\n`);
});

it.each(["0.1.5", "0.0.99", "0.2", "v", "01.2.3", "0.1.7-.", "0.1.7\ntag=v1.0.0"])(
  "rejects invalid or lower versions without writing outputs (%s)",
  (input) => {
    const result = run("0.1.6", input);
    expect(result.status).toBe(1);
    expect(result.output).toBe("");
  }
);

it("uses the exact pushed tag without auto-incrementing or accepting overrides", () => {
  expect(run("0.1.6", "1.0.0", "v0.1.6")).toMatchObject({
    status: 0,
    output: "version=0.1.6\ntag=v0.1.6\nautomatic=false\n"
  });
  expect(run("0.1.6", "", "v0.1.7")).toMatchObject({ status: 1, output: "" });
});

it("rejects an invalid package version before calculating a release", () => {
  expect(run("invalid")).toMatchObject({ status: 1, output: "" });
});
