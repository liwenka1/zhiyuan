#!/usr/bin/env node
import { createRequire } from "node:module";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { seedConnection } from "./connection-fixture.mjs";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mainEntry = path.join(repoRoot, "apps", "desktop", "out", "main", "index.js");
if (process.argv.length > 3) throw new Error("Usage: pnpm smoke:desktop [path-to-packaged-executable]");
const packagedApp = process.argv[2] ? await realpath(process.argv[2]) : null;
const executable = packagedApp ?? require("electron");
// Only the isolated hosted Linux test process lacks a configured Chromium sandbox helper.
const launchArgs = !packagedApp
  ? ["--no-sandbox", mainEntry]
  : process.platform === "linux" && process.env.GITHUB_ACTIONS === "true"
    ? ["--no-sandbox"]
    : [];
const smokeRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), "zhiyuan-desktop-smoke-")));
const workspace = path.join(smokeRoot, "工作区 smoke");
const workspaceAlias = path.join(smokeRoot, "workspace-alias");
const noteName = `${"s".repeat(245)}.md`;
const notePath = path.join(workspace, noteName);
const decoyPath = path.join(workspace, "000-decoy.md");
const mediaPath = path.join(smokeRoot, "media `draft` (preview) [fixture] & # %.png");
const markdownMediaPath = mediaPath.replaceAll("&", "&amp;");
const htmlMediaPath = pathToFileURL(mediaPath)
  .pathname.replace(/^\/([A-Za-z]:\/)/, "$1")
  .replaceAll("&", "&amp;");
const initialContent = `# Desktop smoke\n\nFixture before edit.\n\n![Smoke media\nfixture](${markdownMediaPath})\n\n<img src="${htmlMediaPath}?size=large#detail" alt="Smoke encoded media">\n`;
const expectedContent = "# Desktop smoke edited\n\nSaved through the real editor.\n";
const readyMarker = "ZHIYUAN_SMOKE_READY: editor opened, edited and saved";
const mediaMarker = "ZHIYUAN_SMOKE_MEDIA_READY";
const terminalMarker = "ZHIYUAN_SMOKE_TERMINAL_READY";
const exportMarker = "ZHIYUAN_SMOKE_EXPORT_READY";
const smokeTimeout = 25_000;

function waitForExit(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(fallback);
      resolve();
    };
    const fallback = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolve();
    }, 2_000);
    child.once("exit", onExit);
  });
}

async function runSmokeCase(name, startupPath, bundle) {
  await writeFile(notePath, initialContent);
  // The first row must not be a usable substitute for the argv-selected note.
  const newer = new Date(Date.now() + 60_000);
  await utimes(decoyPath, newer, newer);
  const profileRoot = path.join(smokeRoot, `${name}-profile`);
  await mkdir(profileRoot);
  const fixture = bundle && seedConnection(profileRoot);
  const outputPath = path.join(profileRoot, "electron.log");
  const log = await open(outputPath, "w");
  let child;
  let output;

  try {
    child = spawn(executable, [...launchArgs, startupPath], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOME: profileRoot,
        USERPROFILE: profileRoot,
        CODEX_HOME: path.join(profileRoot, ".codex"),
        ELECTRON_RUN_AS_NODE: "",
        ELECTRON_RENDERER_URL: "",
        ZHIYUAN_SMOKE_TEST: "1",
        ZHIYUAN_SMOKE_TERMINAL: packagedApp ? "1" : "",
        ZHIYUAN_SMOKE_EXPORT: packagedApp ? "1" : "",
        ZHIYUAN_SMOKE_USER_DATA: profileRoot,
        ZHIYUAN_SMOKE_NOTE: notePath,
        ZHIYUAN_SMOKE_MEDIA: mediaPath,
        ...(packagedApp && process.platform !== "win32" ? { SHELL: "/bin/sh" } : {}),
        XDG_CONFIG_HOME: path.join(profileRoot, "config"),
        XDG_CACHE_HOME: path.join(profileRoot, "cache"),
        XDG_DATA_HOME: path.join(profileRoot, "data")
      },
      // Chromium descendants can outlive Electron and keep inherited streams open.
      stdio: ["ignore", log.fd, log.fd]
    });

    const [code, signal] = await once(child, "exit", { signal: AbortSignal.timeout(smokeTimeout) }).catch((error) => {
      if (error.name === "AbortError") throw new Error("Desktop editor smoke timed out after 25 seconds");
      throw error;
    });
    output = await readFile(outputPath, "utf8");
    const ready = output.split(/\r?\n/).includes(readyMarker);
    if (!ready || code !== 0 || signal !== null) {
      throw new Error(`Desktop editor smoke failed (code=${code}, signal=${signal}, ready=${ready})`);
    }
    if (fixture) {
      fixture.verify(bundle, executable);
      console.log("desktop packaged startup updated the managed connection");
    }
    if ((await readFile(notePath, "utf8")) !== expectedContent) {
      throw new Error("Desktop smoke saved unexpected content");
    }
    if (!output.split(/\r?\n/).includes(mediaMarker)) {
      throw new Error("Desktop smoke did not verify the local media protocol");
    }
    if (packagedApp && !output.split(/\r?\n/).includes(terminalMarker)) {
      throw new Error("Packaged app did not confirm a working terminal");
    }
    if (packagedApp && !output.split(/\r?\n/).includes(exportMarker)) {
      throw new Error("Packaged app did not confirm working image and HTML package exports");
    }
  } catch (error) {
    if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await waitForExit(child);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await waitForExit(child);
      }
    }
    output ??= await readFile(outputPath, "utf8").catch(() => "");
    throw new Error(`${name}: ${error.message}\n${output.slice(-32_000)}`);
  } finally {
    await log.close();
  }
  console.log(`desktop editor smoke passed: ${name} startup automatically selected, edited and saved the note`);
  console.log(`desktop local media smoke passed: ${name} startup loaded the image and verified a partial response`);
  if (packagedApp) console.log(`desktop terminal smoke passed: ${name} startup`);
  if (packagedApp) console.log(`desktop image and HTML package export smoke passed: ${name} startup`);
}

async function checkPackagedAdapter(appPath) {
  const resources =
    process.platform === "darwin"
      ? path.resolve(path.dirname(appPath), "../Resources")
      : path.join(path.dirname(appPath), "resources");
  const bundle = path.join(resources, "zhiyuan-notes");
  for (const file of ["SKILL.md", "package.json", "scripts/zhiyuan.mjs"]) {
    const expected = await readFile(path.join(repoRoot, "skills", "zhiyuan-notes", file));
    if (!expected.equals(await readFile(path.join(bundle, file))))
      throw new Error("Outdated bundled adapter file: " + file);
  }
  const reply = execFileSync(appPath, [path.join(bundle, "scripts", "zhiyuan.mjs"), "mcp"], {
    cwd: smokeRoot,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ZHIYUAN_NOTES_ADAPTER: "desktop-v1" },
    input:
      [
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            clientInfo: { name: "zhiyuan-smoke", version: "1.0.0" },
            capabilities: {}
          }
        },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/list", params: {} }
      ]
        .map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }))
        .join("\n") + "\n",
    timeout: 8000,
    encoding: "utf8"
  });
  const [init, list] = reply
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  if (init.result?.serverInfo?.name !== "zhiyuan-notes" || list.result?.tools?.length !== 15)
    throw new Error("Packaged runtime did not start all collaboration tools");
  console.log(`desktop packaged adapter smoke passed: skill, version and ${list.result.tools.length} local tools`);
  return bundle;
}

try {
  const bundle = packagedApp && (await checkPackagedAdapter(packagedApp));
  await mkdir(workspace);
  await copyFile(path.join(repoRoot, "apps/desktop/resources/icon.png"), mediaPath);
  await writeFile(decoyPath, "# Decoy note\n\nThis file must not be opened by the smoke test.\n");
  await symlink(workspace, workspaceAlias, process.platform === "win32" ? "junction" : "dir");
  await runSmokeCase("canonical", notePath, bundle);
  await runSmokeCase("symlink", path.join(workspaceAlias, noteName));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await rm(smokeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
