import { appendFileSync, readFileSync } from "node:fs";

// The prepare job runs before dependencies are installed.
function parseCore(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/.test(version)) {
    throw new Error("Invalid release version. Expected x.y.z or x.y.z-suffix.");
  }
  const parts = version.split("-")[0].split(".");
  const numbers = parts.map(Number);
  if (numbers.some((n, i) => !Number.isSafeInteger(n) || String(n) !== parts[i])) {
    throw new Error("Version components must be safe integers without leading zeros.");
  }
  return numbers;
}

function nextPatch(current, [major, minor, patch]) {
  // A prerelease already carries the target patch number.
  return current.includes("-") ? current.split("-")[0] : [major, minor, patch + 1].join(".");
}

const { GITHUB_EVENT_NAME, GITHUB_REF_NAME, GITHUB_OUTPUT, INPUT_VERSION } = process.env;
const current = JSON.parse(readFileSync("apps/desktop/package.json", "utf8")).version;
const core = parseCore(current);
let version = current;
let automatic = false;

if (GITHUB_EVENT_NAME === "workflow_dispatch") {
  const requested = INPUT_VERSION?.trim();
  automatic = !requested;
  version = automatic ? nextPatch(current, core) : requested.replace(/^v/, "");

  // Explicit reruns may reuse a version, but must never roll back the numeric version.
  const next = parseCore(version);
  const changed = next.findIndex((part, i) => part !== core[i]);
  if (changed !== -1 && next[changed] < core[changed]) {
    throw new Error(`${version} is lower than the current version ${current}`);
  }
} else if (GITHUB_EVENT_NAME === "push") {
  if (GITHUB_REF_NAME !== `v${current}`) {
    throw new Error(`Pushed tag must match desktop package version v${current}`);
  }
} else {
  throw new Error("Expected a manual release or a tag push.");
}

console.log(automatic ? `Automatically selected v${version} from v${current}` : `Using v${version}`);
appendFileSync(GITHUB_OUTPUT, `version=${version}\ntag=v${version}\nautomatic=${automatic}\n`);
