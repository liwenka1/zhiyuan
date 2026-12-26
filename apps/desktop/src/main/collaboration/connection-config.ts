import { parse } from "smol-toml";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";

const service = "zhiyuan_notes";
const header = "[mcp_servers.zhiyuan_notes]";
const marker = "# Managed by Zhiyuan (zhiyuan-notes)";
const environment = { ELECTRON_RUN_AS_NODE: "1", ZHIYUAN_NOTES_ADAPTER: "desktop-v1" };

function decode(content: string) {
  const document = parse(content) as Record<string, unknown>;
  const servers = document.mcp_servers;
  if (servers !== undefined && (!servers || typeof servers !== "object" || Array.isArray(servers)))
    throw new Error("Unexpected MCP configuration");
  const entries = servers as Record<string, unknown> | undefined;
  // smol-toml returns null-prototype tables. Compare the owned fields by value.
  const current = structuredClone(entries?.[service]);
  if (entries) {
    delete entries[service];
    if (!Object.keys(entries).length) delete document.mcp_servers;
  }
  return { current, rest: document };
}

function registration(command: string, script: string, legacy = false) {
  return { command, args: [script, "mcp"], ...(!legacy && { env: environment }) };
}

function block(command: string, script: string, legacy = false) {
  const fields = [header, "command = " + JSON.stringify(command), "args = [" + JSON.stringify(script) + ', "mcp"]'];
  if (!legacy)
    fields.push(
      "",
      header.slice(0, -1) + ".env]",
      ...Object.entries(environment).map(([name, value]) => name + " = " + JSON.stringify(value))
    );
  return fields.join("\n") + "\n";
}

export interface Registration {
  state: "none" | "legacy" | "current" | "outdated" | "foreign";
  clean: string;
  legacySource?: string;
}

// Keep every unrelated byte, including comments. If a table is non-standard or has
// extra keys, it may be user-owned. Never try to normalize or delete it.
export function inspectConfig(content: string, command: string, script: string): Registration {
  const { current, rest } = decode(content);
  const foreign: Registration = { state: "foreign", clean: content };
  if (current === undefined) return { state: "none", clean: content };
  const old = current as { command?: string; args?: unknown[] };
  if (typeof old.command !== "string" || !Array.isArray(old.args) || typeof old.args[0] !== "string") return foreign;
  const previous = old.args[0];
  const legacy = isDeepStrictEqual(current, registration(old.command, previous, true));
  if (legacy) {
    if (
      !path.isAbsolute(previous) ||
      !previous.endsWith(path.join("skills", "zhiyuan-notes", "scripts", "zhiyuan.mjs")) ||
      !/^node(?:\.exe)?$/i.test(path.basename(old.command))
    )
      return foreign;
  } else if (!isDeepStrictEqual(current, registration(old.command, previous))) return foreign;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let raw = block(old.command, previous, legacy).replaceAll("\n", eol);
  if (content.endsWith(raw.trimEnd())) raw = raw.trimEnd();
  let start = content.indexOf(raw);
  if (start < 0 || content.indexOf(raw, start + 1) !== -1 || (start > 0 && content[start - 1] !== "\n")) return foreign;
  const end = start + raw.length;
  const before = content.slice(0, start);
  if (!legacy && (before === marker + eol || before.endsWith(eol + marker + eol))) {
    start -= marker.length + eol.length;
    // A different client may have appended a table since we connected. Keep
    // a separator if the original file did not have a trailing newline.
    if (start && (end === content.length || before.endsWith(eol + eol + marker + eol))) start -= eol.length;
  }
  const clean = content.slice(0, start) + content.slice(end);
  const after = decode(clean);
  if (after.current !== undefined || !isDeepStrictEqual(rest, after.rest)) return foreign;
  if (legacy) return { state: "legacy", clean, legacySource: path.dirname(path.dirname(previous)) };
  return { state: old.command === command && previous === script ? "current" : "outdated", clean };
}

export function registerConfig(clean: string, command: string, script: string) {
  const eol = clean.includes("\r\n") ? "\r\n" : "\n";
  const next = clean + ((clean ? "\n" : "") + marker + "\n" + block(command, script)).replaceAll("\n", eol);
  const checked = inspectConfig(next, command, script);
  if (checked.state !== "current" || checked.clean !== clean)
    throw new Error("Cannot preserve the existing configuration");
  return next;
}
