import { isUtf8 } from "node:buffer";
import fs, { type BigIntStats } from "node:fs";
import path from "node:path";
import { isRelativePath } from "@shared/resource-path";
import { publishStagedFile, removePublishedFile } from "../file-system/staged-output";
import { getLocalMediaType } from "../security/local-file";
import { validatePathInWorkspace } from "../security/path-validator";

type VerifyTarget = (target: string) => void;

async function withAvailableName<T>(requested: string, save: (candidate: string) => T | Promise<T>): Promise<T> {
  const { dir, name, ext } = path.parse(requested);
  let stem = name;
  let index = 0;
  while (index < 10_000) {
    const candidate = index ? path.join(dir, `${stem} (${index})${ext}`) : requested;
    try {
      return await save(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") index++;
      else if (code === "ENAMETOOLONG" && index && stem) stem = [...stem].slice(0, -1).join("");
      else throw error;
    }
  }
  throw new Error("Cannot find an available file name");
}

interface Directory {
  path: string;
  stat: BigIntStats;
}

function openAssetDirectory(targetDir: string, verify: VerifyTarget) {
  return withAvailableName(path.join(targetDir, "assets"), (candidate) => {
    verify(targetDir);
    let created = true;
    try {
      fs.mkdirSync(candidate);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !fs.lstatSync(candidate).isDirectory()) throw error;
      created = false;
    }
    return { path: candidate, stat: fs.lstatSync(candidate, { bigint: true }), created };
  });
}

function isSameDirectory(directory: Directory): boolean {
  try {
    const stat = fs.lstatSync(directory.path, { bigint: true });
    return stat.isDirectory() && stat.dev === directory.stat.dev && stat.ino === directory.stat.ino;
  } catch {
    return false;
  }
}

function resolveSourceImage(sourceDir: string, imagePath: string) {
  const candidate = path.resolve(sourceDir, imagePath);
  const relative = path.relative(sourceDir, candidate);
  if (
    !isRelativePath(imagePath) ||
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(".." + path.sep)
  )
    return;
  const resolved = validatePathInWorkspace(sourceDir, candidate);
  if (
    resolved.isValid &&
    getLocalMediaType(resolved.normalizedPath)?.startsWith("image/") &&
    fs.statSync(resolved.normalizedPath).isFile()
  ) {
    return resolved.normalizedPath;
  }
  return undefined;
}

export async function importMarkdownFile(source: string, targetDir: string, fileName: string, verify: VerifyTarget) {
  verify(targetDir);
  const requested = path.join(targetDir, fileName);
  const copyOriginal = () =>
    withAvailableName(requested, async (candidate) => {
      verify(candidate);
      await fs.promises.copyFile(source, candidate, fs.constants.COPYFILE_EXCL);
      return candidate;
    });
  const bytes = await fs.promises.readFile(source);
  // Plain notes and other encodings keep their original bytes and copy semantics.
  if ((!bytes.includes("![") && !bytes.includes("<")) || !isUtf8(bytes)) {
    return { targetPath: await copyOriginal(), unavailable: [] };
  }
  const text = bytes.toString("utf8");
  if (!/!\[|<img[\s/>]/i.test(text)) return { targetPath: await copyOriginal(), unavailable: [] };

  const { relativeImageLinks, importedImageUrl, rewriteMarkdownDestinations } = await import("./markdown-image-links");
  verify(targetDir);
  // The Markdown parser starts its offsets after a UTF-8 BOM. Keep it in the saved copy.
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const markdown = text.slice(bom.length);
  const destinations = relativeImageLinks(markdown);
  const sourceDir = path.dirname(source);
  const copied = new Map<string, string>();
  const unavailable = new Set<string>();
  const replacements = new Map<number, string>();
  const published = new Map<string, BigIntStats>();
  let staging: Directory | undefined;
  let directory: (Directory & { created: boolean }) | undefined;
  let committed = false;
  let imageIndex = 0;

  function verifyDirectory(dir: Directory) {
    verify(dir.path);
    if (!isSameDirectory(dir)) throw new Error("The image destination changed");
  }

  try {
    for (const { start, imagePath, suffix } of destinations) {
      verify(targetDir);
      try {
        const from = resolveSourceImage(sourceDir, imagePath);
        if (!from) throw new Error("Image is outside the source folder or unavailable");
        let saved = copied.get(from);
        if (!saved) {
          if (!staging) {
            const temp = await fs.promises.mkdtemp(path.join(targetDir, ".zhiyuan-import-"));
            staging = { path: temp, stat: fs.lstatSync(temp, { bigint: true }) };
          }
          const staged = path.join(staging.path, String(++imageIndex));
          verifyDirectory(staging);
          if (resolveSourceImage(sourceDir, imagePath) !== from) throw new Error("The source image changed");
          await fs.promises.copyFile(from, staged, fs.constants.COPYFILE_EXCL);
          directory ??= await openAssetDirectory(targetDir, verify);
          const assets = directory;
          const savedPath = await withAvailableName(
            path.join(assets.path, path.basename(imagePath)),
            async (candidate) => {
              const identity = await publishStagedFile(staged, candidate, () => verifyDirectory(assets));
              if (identity) published.set(candidate, identity);
              return candidate;
            }
          );
          saved = path.relative(targetDir, savedPath);
          copied.set(from, saved);
        }
        replacements.set(start, importedImageUrl(saved, suffix));
      } catch {
        verify(targetDir);
        unavailable.add(imagePath);
      }
    }

    let targetPath: string;
    if (staging && directory && replacements.size) {
      const assets = directory;
      const stagedNote = path.join(staging.path, "note");
      verifyDirectory(staging);
      const updated = rewriteMarkdownDestinations(markdown, destinations, ({ start }) => replacements.get(start));
      await fs.promises.writeFile(stagedNote, bom + updated, { flag: "wx" });
      targetPath = await withAvailableName(requested, async (candidate) => {
        await publishStagedFile(stagedNote, candidate, () => {
          verifyDirectory(assets);
          verify(candidate);
        });
        return candidate;
      });
    } else {
      targetPath = await copyOriginal();
    }
    committed = true;
    return { targetPath, unavailable: [...unavailable] };
  } finally {
    if (directory && isSameDirectory(directory)) {
      if (!committed) {
        for (const [file, identity] of published) removePublishedFile(file, identity);
      }
      if (directory.created && (!committed || !published.size)) await fs.promises.rmdir(directory.path).catch(() => {});
    }
    if (staging && isSameDirectory(staging)) {
      await fs.promises.rm(staging.path, { recursive: true, force: true }).catch(() => {});
    }
  }
}
