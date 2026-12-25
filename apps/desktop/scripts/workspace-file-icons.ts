import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { workspaceFileExtensions, workspaceFileKind, type WorkspaceFileKind } from "../src/shared/workspace-files";

type Associations = { fileNames: Record<string, string>; fileExtensions: Record<string, string> };
interface IconTheme extends Associations {
  light: Associations;
  iconDefinitions: Record<string, { iconPath: string }>;
}

const kindIcons: Record<WorkspaceFileKind, string> = {
  markdown: "markdown",
  text: "document",
  document: "file",
  image: "image",
  audio: "audio",
  video: "video",
  archive: "zip"
};
const specialNames = [
  "readme.md",
  "changelog.md",
  "license.md",
  "license.txt",
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "tsconfig.json",
  "jsconfig.json",
  "vite.config.js",
  "vite.config.ts",
  "vitest.config.js",
  "vitest.config.ts",
  "eslint.config.js"
];

// 仅构建时读取主题。渲染进程按名称和扩展名查表，所有文件共用一份静态 CSS。
export function workspaceFileIcons(): Plugin {
  const root = resolve(__dirname, "../node_modules/material-icon-theme");
  const manifest = resolve(root, "dist/material-icons.json");
  const theme: IconTheme = JSON.parse(readFileSync(manifest, "utf8"));
  const extensions: Record<string, string> = {};
  const names: Record<string, string> = {};
  const variants = new Map<string, string>();
  for (const ext of workspaceFileExtensions) {
    const kind = workspaceFileKind("." + ext)!;
    // 主题把 ogg 当作视频，且没有单独的 apng / oga。以工作区的媒体分类为准。
    const media = kind === "audio" || kind === "video" || (kind === "image" && ext !== "svg");
    const icon = media ? kindIcons[kind] : (theme.fileExtensions[ext] ?? kindIcons[kind]);
    extensions[ext] = icon;
    if (!media && theme.light.fileExtensions[ext]) variants.set(icon, theme.light.fileExtensions[ext]);
  }
  for (const name of specialNames) {
    const icon = theme.fileNames[name];
    names[name] = icon;
    if (theme.light.fileNames[name]) variants.set(icon, theme.light.fileNames[name]);
  }
  names["readme.markdown"] = names["readme.md"];
  const icons = new Set([...Object.values(extensions), ...Object.values(names), ...Object.values(kindIcons)]);
  const asset = (icon: string) => {
    const file = resolve(root, "dist", theme.iconDefinitions[icon].iconPath);
    return `url(data:image/svg+xml;base64,${readFileSync(file).toString("base64")})`;
  };
  const id = "virtual:workspace-file-icons";
  return {
    name: "workspace-file-icons",
    resolveId(source) {
      return source === id || source === id + ".css" ? "\0" + source : null;
    },
    load(source) {
      if (source === "\0" + id) {
        return `import "${id}.css"; export default ${JSON.stringify({ extensions, names, kinds: kindIcons })}`;
      }
      if (source === "\0" + id + ".css") {
        return [...icons]
          .map((icon) => {
            const selector = `[data-file-icon="${icon}"]`;
            const light = variants.get(icon);
            const css = `${selector}{background-image:${asset(icon)}}`;
            return light ? css + `:root:not(.dark) ${selector}{background-image:${asset(light)}}` : css;
          })
          .join("\n");
      }
      return null;
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "licenses/material-icon-theme.txt",
        source: readFileSync(resolve(root, "LICENSE"))
      });
    }
  };
}
