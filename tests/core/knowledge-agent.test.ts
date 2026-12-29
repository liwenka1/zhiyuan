import { expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runKnowledgeAgent } from "../../apps/desktop/src/main/collaboration/knowledge-agent";

it.runIf(process.env.ZHIYUAN_LIVE_TEST === "1")(
  "uses the installed client and isolated material reader with a live model",
  async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "zy-knowledge-"));
    try {
      const marker = randomBytes(5).toString("hex");
      const docs = [
        {
          file: "计划.md",
          version: "a",
          lines: [{ loc: "L1", text: "青屿识别码为 " + marker + "，需要预留六万元。" }]
        },
        { file: "清单.csv", version: "b", lines: [{ loc: "R2", text: "C1=青屿 | C2=42 万元" }] }
      ];
      const result = await runKnowledgeAgent({
        directory,
        documents: docs,
        signal: AbortSignal.timeout(160000),
        ephemeral: true,
        adapter: path.resolve("skills/zhiyuan-notes/scripts/zhiyuan.mjs"),
        progress: () => {},
        job: {
          files: docs,
          question: false,
          purpose: "写一篇简明预算说明，列出青屿识别码和清单中的金额。分别引用两份材料。"
        }
      });
      expect(result.body).toContain(marker);
      expect(result.body).toContain("42");
      expect(new Set(result.citations.map((s) => s.file)).size).toBe(2);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  170000
);

it.runIf(process.env.ZHIYUAN_LIVE_TEST === "1")(
  "splits two separate subjects into independently reviewable pages using a live model",
  async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "zy-knowledge-"));
    try {
      const salt = randomBytes(4).toString("hex");
      const docs = [
        {
          file: "技术发布.md",
          version: "a",
          lines: [{ loc: "L1", text: "产品内部测试批次为 " + salt + "，由研发组参加。" }]
        },
        { file: "年会.csv", version: "b", lines: [{ loc: "R2", text: "C1=年会地点 | C2=玉兰厅 | C3=上午9点" }] }
      ];
      const result = await runKnowledgeAgent({
        directory,
        documents: docs,
        signal: AbortSignal.timeout(180000),
        ephemeral: true,
        adapter: path.resolve("skills/zhiyuan-notes/scripts/zhiyuan.mjs"),
        progress: () => {},
        job: {
          files: docs,
          split: true,
          question: false,
          purpose:
            "分别生成两个独立主题。技术发布记录写明内部测试批次，年会通知写明地点，另一个主题的资料只在 sources 简述，正文引用各自证据。"
        }
      });
      const pages = [result, ...("more" in result ? result.more : [])];
      expect(pages).toHaveLength(2);
      expect(new Set(pages.map((p) => p.title)).size).toBe(2);
      expect(pages.some((p) => p.body.includes(salt))).toBe(true);
      expect(pages.some((p) => p.body.includes("玉兰厅"))).toBe(true);
      expect(pages.every((p) => p.sources.length === 2 && p.citations.length > 0)).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  190000
);
