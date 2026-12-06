import { createUrlTransformer, decodeLocalResourceUrl } from "@shared";
import { escapeMarkdownAssetUrl, getMarkdownAssetDestinations } from "@shared/markdown-asset-destinations";
import { rewriteMarkdownDestinations } from "@shared/markdown-links";

export interface MarkdownAsset {
  localPath: string;
  suffix: string;
  start: number;
  end: number;
}

export function collectLocalMarkdownAssets(
  markdown: string,
  notePath?: string,
  workspacePath?: string | null
): MarkdownAsset[] {
  const assets: MarkdownAsset[] = [];
  const resolve = createUrlTransformer(notePath, { syntax: "markdown", workspacePath });
  const resolveNative = createUrlTransformer(notePath, { workspacePath });

  for (const { originalUrl, start, end, url, syntax } of getMarkdownAssetDestinations(markdown, {
    includeLinks: true,
    workspacePath
  })) {
    // Repaired local destinations are already encoded. An intact wrapper can still enclose an external URL.
    const quoted = syntax === "markdown" && /^["']/.test(url) ? originalUrl.match(/^(["'])(.*)\1$/) : null;
    const resource = quoted ? resolveNative(quoted[2].trim()) : resolve(url);
    if (!resource.startsWith("local-resource://")) continue;
    try {
      const local = new URL(resource);
      if (local.searchParams.has("__window")) local.searchParams.delete("__window");
      assets.push({ localPath: decodeLocalResourceUrl(resource), suffix: local.search + local.hash, start, end });
    } catch {
      // Ignore malformed resource URLs.
    }
  }
  return assets;
}

export function replaceMarkdownAssetUrls(
  markdown: string,
  assets: readonly MarkdownAsset[],
  replacements: ReadonlyMap<string, string>
): string {
  return rewriteMarkdownDestinations(markdown, assets, ({ localPath, suffix }) => {
    const remote = replacements.get(localPath);
    return remote === undefined ? undefined : escapeMarkdownAssetUrl(remote + suffix);
  });
}
