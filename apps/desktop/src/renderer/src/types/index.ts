import type { WorkspaceFolderInfo } from "@shared";

/**
 * 文件夹类型
 */
export interface Folder extends Pick<WorkspaceFolderInfo, "id" | "name" | "isRss"> {
  path?: string; // 文件夹路径
  noteCount?: number;
  unfilteredCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * 笔记类型
 */
export interface Note {
  id: string;
  title: string;
  content: string;
  unavailable?: boolean;
  deferred?: { bytes: number }; // 正文尚未读取时禁止编辑、导出或写回占位内容
  fileName?: string; // 文件名
  filePath?: string; // 文件路径
  folderId?: string | null; // 直接父目录的相对路径，未设置时表示根目录
  isPinned?: boolean;
  createdAt?: string;
  updatedAt?: string;
  github?: {
    issueNumber?: number;
    issueUrl?: string;
  };
}

/**
 * 编辑区视图模式
 * edit: 编辑模式
 * preview: 预览模式
 * split: 分栏模式（编辑器 + 预览）
 */
export type EditorViewMode = "edit" | "preview" | "split";

/**
 * 预览配置
 */
export interface PreviewConfig {
  showToc: boolean; // 是否显示目录
  syncScroll: boolean; // 是否同步滚动（分屏模式）
  exportPreview: boolean; // 是否使用导出样式预览
}
