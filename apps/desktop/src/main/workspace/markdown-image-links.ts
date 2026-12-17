import path from "node:path";
import { escapeMarkdownAssetUrl, getMarkdownAssetDestinations } from "@shared/markdown-asset-destinations";
import { decodeResourcePath, isRelativePath, relativeResourceUrl, splitResourceReference } from "@shared/resource-path";
import { getLocalMediaType } from "../security/local-file";

export { rewriteMarkdownDestinations } from "@shared/markdown-links";

export function relativeImageLinks(markdown: string) {
  return getMarkdownAssetDestinations(markdown).flatMap(({ start, end, url }) => {
    if (!isRelativePath(url)) return [];
    const { pathname, suffix } = splitResourceReference(url);
    const imagePath = decodeResourcePath(pathname.replaceAll("\\", "/"));
    return getLocalMediaType(imagePath)?.startsWith("image/") ? [{ start, end, imagePath, suffix }] : [];
  });
}

export function relativeImageUrl(relativePath: string, suffix: string): string {
  return relativeResourceUrl(relativePath.split(path.sep)) + escapeMarkdownAssetUrl(suffix);
}
