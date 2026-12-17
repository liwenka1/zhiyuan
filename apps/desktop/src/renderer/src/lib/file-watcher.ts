import { isAttachment } from "@shared/workspace-files";
import { Note } from "@/types";
import { fileIpc } from "@/ipc";
import { parseGitHubMetadata } from "@/lib/github-metadata";

/**
 * 处理外部添加的文件
 */
export async function handleFileAdded(filePath: string, fullPath: string, existingNotes: Note[]): Promise<Note | null> {
  // 检查是否已存在（避免重复添加）
  const existingNote = existingNotes.find((n) => n.id === filePath);
  if (existingNote) return null;

  try {
    const attachment = isAttachment(filePath);
    if (attachment && !(await fileIpc.canRead(fullPath))) return null;
    const content = attachment ? "" : (await fileIpc.read(fullPath)).content;

    // 子目录中的笔记归到所属的一级文件夹，与工作区扫描一致。
    const pathParts = filePath.split("/");
    const folderId = pathParts.length > 1 ? pathParts[0] : undefined;

    // 提取文件名
    const fileName = pathParts[pathParts.length - 1];

    // 创建新笔记对象
    const githubMetadata = attachment ? undefined : parseGitHubMetadata(content);
    const newNote: Note = {
      id: filePath,
      title: fileName.replace(/\.md$/i, ""),
      content,
      fileName,
      filePath: fullPath,
      folderId,
      isPinned: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      github: githubMetadata
    };

    return newNote;
  } catch {
    return null;
  }
}

/**
 * 处理外部修改的文件
 */
export async function handleFileChanged(_filePath: string, fullPath: string): Promise<string | null> {
  try {
    // 读取更新后的内容
    const { content } = await fileIpc.read(fullPath);
    return content;
  } catch {
    return null;
  }
}
