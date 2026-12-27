import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";

export const diffOptions = { scanLimit: 1000, timeout: 400 };

// Both the review and recovery paths use line offsets in LF-normalized text.
export function textChanges(before: string, after: string) {
  return Chunk.build(Text.of(before.split("\n")), Text.of(after.split("\n")), diffOptions);
}
