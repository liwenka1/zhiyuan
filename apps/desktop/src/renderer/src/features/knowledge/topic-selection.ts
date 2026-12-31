import type { TopicInfo } from "@shared/knowledge";

// The text itself can occur in multiple topics. Both ends must still belong to the referenced revision.
export function selectedTopicText(library: string, topic: Pick<TopicInfo, "file" | "version" | "content">) {
  const selected = window.getSelection();
  if (!selected?.anchorNode || !selected.focusNode || selected.isCollapsed) return "";
  const host = document.querySelector<HTMLElement>("[data-kb-topic] [data-topic-file]");
  if (
    !host ||
    host.dataset.topicLibrary !== library ||
    host.dataset.topicFile !== topic.file ||
    host.dataset.topicVersion !== topic.version ||
    !host.contains(selected.anchorNode) ||
    !host.contains(selected.focusNode)
  )
    return "";
  const text = selected.toString();
  return topic.content?.includes(text) ? text.slice(0, 2000) : "";
}
