const mediaTypes = new Map([
  [".apng", "image/apng"],
  [".avif", "image/avif"],
  [".bmp", "image/bmp"],
  [".gif", "image/gif"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".aac", "audio/aac"],
  [".flac", "audio/flac"],
  [".m4a", "audio/mp4"],
  [".mp3", "audio/mpeg"],
  [".oga", "audio/ogg"],
  [".ogg", "audio/ogg"],
  [".opus", "audio/ogg"],
  [".wav", "audio/wav"],
  [".m4v", "video/mp4"],
  [".mov", "video/quicktime"],
  [".mp4", "video/mp4"],
  [".ogv", "video/ogg"],
  [".webm", "video/webm"]
]);

const markdown = new Set(["md", "markdown"]);
const documents = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "epub"]);
const sourceTypes = new Set([
  "txt",
  "log",
  "json",
  "jsonc",
  "jsonl",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "properties",
  "csv",
  "tsv",
  "html",
  "htm",
  "mdx",
  "css",
  "scss",
  "less",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "mts",
  "cts",
  "tsx",
  "vue",
  "svelte",
  "py",
  "go",
  "rs",
  "c",
  "h",
  "cc",
  "hh",
  "cpp",
  "hpp",
  "cs",
  "java",
  "rb",
  "php",
  "swift",
  "kt",
  "kts",
  "sh",
  "bash",
  "zsh",
  "sql",
  "lua",
  "r",
  "dart",
  "graphql",
  "proto"
]);
const archives = new Set(["zip", "7z", "rar", "tar", "gz", "bz2", "xz"]);

export const workspaceFileExtensions = [
  ...markdown,
  ...sourceTypes,
  ...documents,
  ...archives,
  ...Array.from(mediaTypes.keys(), (extension) => extension.slice(1))
];

export type WorkspaceFileKind = "markdown" | "text" | "image" | "audio" | "video" | "document" | "archive";

export function extension(file: string) {
  return /\.([^./\\]+)$/.exec(file)?.[1].toLowerCase() ?? "";
}

export function getLocalMediaType(file: string): string | undefined {
  return mediaTypes.get("." + extension(file));
}

/** The same allowlist drives discovery, drops, previews and file operations. */
export function workspaceFileKind(file: string): WorkspaceFileKind | undefined {
  const ext = extension(file);
  if (markdown.has(ext)) return "markdown";
  if (sourceTypes.has(ext)) return "text";
  if (documents.has(ext)) return "document";
  if (archives.has(ext)) return "archive";
  const mime = mediaTypes.get("." + ext);
  if (mime?.startsWith("image/")) return "image";
  if (mime?.startsWith("audio/")) return "audio";
  if (mime?.startsWith("video/")) return "video";
  return undefined;
}

export function workspaceFileMode(file: string): "edit" | "preview" | "unavailable" {
  const kind = workspaceFileKind(file);
  if (kind === "markdown" || kind === "text") return "edit";
  return kind && kind !== "archive" ? "preview" : "unavailable";
}

export function isEditableFile(file: string) {
  return workspaceFileMode(file) === "edit";
}

// The in-memory note store can also contain unsaved notes without an extension.
export function isReadOnlyFile(file: string) {
  return isAttachment(file) && !isEditableFile(file);
}

/** Non-note files never receive Markdown actions. */
export function isAttachment(file: string): boolean {
  const kind = workspaceFileKind(file);
  return !!kind && kind !== "markdown";
}
