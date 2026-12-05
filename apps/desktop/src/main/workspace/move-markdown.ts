import { isUtf8 } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { isExclusiveRenameUnsupported, renameExclusive } from "../file-system/exclusive-rename";
import { isUnchangedFile, writeStagedFile } from "../file-system/staged-output";

async function rebaseImages(bytes: Buffer, from: string, to: string): Promise<string | undefined> {
  if ((!bytes.includes("![") && !bytes.includes("<")) || !isUtf8(bytes)) return;
  const { relativeImageLinks, relativeImageUrl, rewriteMarkdownDestinations } = await import("./markdown-image-links");
  const text = bytes.toString("utf8");
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const markdown = text.slice(bom.length);
  const updated = rewriteMarkdownDestinations(markdown, relativeImageLinks(markdown), ({ imagePath, suffix }) => {
    const image = path.join(from, imagePath);
    if (path.join(to, imagePath) === image) return;
    return relativeImageUrl(path.relative(to, image), suffix);
  });
  return updated === markdown ? undefined : bom + updated;
}

export async function moveMarkdownFile(oldPath: string, newPath: string, verifyPaths?: () => void): Promise<void> {
  const source = await fs.promises.lstat(oldPath, { bigint: true });
  const bytes = await fs.promises.readFile(oldPath);
  const updated = await rebaseImages(bytes, path.dirname(oldPath), path.dirname(newPath));
  const verifySource = () => {
    verifyPaths?.();
    if (!isUnchangedFile(oldPath, source)) throw new Error("The source note changed during the move");
  };
  if (updated === undefined) {
    if (source.ino !== 0n) verifySource();
    else verifyPaths?.();
    try {
      return await renameExclusive(oldPath, newPath);
    } catch (error) {
      if (!isExclusiveRenameUnsupported(error) && (error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    }
  }
  verifySource();
  await writeStagedFile(newPath, updated ?? bytes, {
    mode: Number(source.mode & 0o7777n),
    verifyDestination: verifySource,
    afterPublish: () => {
      verifySource();
      fs.unlinkSync(oldPath);
    }
  });
}
