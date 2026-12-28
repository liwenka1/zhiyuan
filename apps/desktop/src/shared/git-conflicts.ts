// Keep the exact separators and line endings around each conflict. A manual edit
// replaces only the disputed lines, never the rest of the auto-merged document.
export interface ConflictBlock {
  start: number;
  end: number;
  local: string;
  remote: string;
}

export function conflictBlocks(text: string): ConflictBlock[] {
  const blocks: ConflictBlock[] = [];
  let start = -1,
    local = -1,
    base = -1,
    remote = -1;
  for (const match of text.matchAll(/^(<{7}|\|{7}|={7}|>{7})(?: [^\n\r]*)?(?:\r?\n|$)/gm)) {
    const pos = match.index;
    const next = pos + match[0].length;
    const kind = match[1][0];
    if (kind === "<" && start < 0) {
      start = pos;
      local = next;
    } else if (kind === "|" && start >= 0 && base < 0 && remote < 0) {
      base = pos;
    } else if (kind === "=" && start >= 0 && remote < 0) {
      if (base < 0) base = pos;
      remote = next;
    } else if (kind === ">" && remote >= 0) {
      blocks.push({ start, end: next, local: text.slice(local, base), remote: text.slice(remote, pos) });
      start = local = base = remote = -1;
    } else if (kind !== "=" || start >= 0) {
      return [];
    }
  }
  return start < 0 ? blocks : [];
}

export type ConflictChoices = (string | null)[];

export function resolveBlocks(text: string, choices: ConflictChoices): string {
  const blocks = conflictBlocks(text);
  if (!blocks.length || choices.length !== blocks.length) throw new Error("Conflict changed");
  let result = "",
    from = 0;
  for (const [i, block] of blocks.entries()) {
    const choice = choices[i];
    if (typeof choice !== "string" || choice.includes("\0") || /^(?:<{7}|>{7})(?: |$)/m.test(choice))
      throw new Error("Unresolved conflict");
    result += text.slice(from, block.start) + choice;
    // The textarea edits whole lines. A typed replacement without a final
    // newline must not join the next unchanged line to the user's last line.
    if (choice && block.end < text.length && !choice.endsWith("\n")) {
      result += text.slice(block.end - 2, block.end) === "\r\n" ? "\r\n" : "\n";
    }
    from = block.end;
  }
  return result + text.slice(from);
}
