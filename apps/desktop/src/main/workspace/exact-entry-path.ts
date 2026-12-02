import fs from "node:fs";
import path from "node:path";

export type DirectoryEntries = Map<string, Promise<Map<string, fs.Dirent>>>;

async function findExactEntry(parent: string, name: string, cache?: DirectoryEntries): Promise<fs.Dirent | undefined> {
  if (!cache) {
    // A single receipt lookup can stop as soon as it finds the entry.
    const directory = await fs.promises.opendir(parent);
    for await (const entry of directory) {
      if (entry.name === name) return entry;
    }
    return undefined;
  }

  let entries = cache.get(parent);
  if (!entries) {
    entries = fs.promises
      .readdir(parent, { withFileTypes: true })
      .then((items) => new Map(items.map((entry) => [entry.name, entry])));
    cache.set(parent, entries);
  }
  return (await entries).get(name);
}

export async function hasExactEntryPath(
  workspacePath: string,
  relativePath: string,
  isDirectory: boolean,
  entriesByParent?: DirectoryEntries
): Promise<boolean> {
  let parent = workspacePath;
  const parts = relativePath.split("/");
  for (const [index, name] of parts.entries()) {
    const entry = await findExactEntry(parent, name, entriesByParent);
    const expectDirectory = index < parts.length - 1 || isDirectory;
    if (expectDirectory ? !entry?.isDirectory() : !entry?.isFile()) return false;
    parent = path.join(parent, name);
  }
  return true;
}
