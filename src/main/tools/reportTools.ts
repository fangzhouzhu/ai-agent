import { tool, type DynamicStructuredTool } from "@langchain/core/tools";
import { toolSchemas } from './schemas';
import * as fs from "fs";
import * as path from "path";
import { renderPdfReport } from "../runtime/pdfReport";
import { reportDeck } from "../runtime/pptxReport";
import { ensureWritableTarget, getDefaultArtifactDir } from "./policy";

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

function resolveOutputPath(filePath: string): string {
  const safeInput = filePath?.trim() || path.join(getDefaultArtifactDir(), "report");
  const resolved = path.resolve(safeInput);
  ensureWritableTarget(resolved);
  return resolved;
}

// ─── PDF 生成工具 ─────────────────────────────────────────────────────────────

export const generatePdfTool = tool(
  async ({ filePath, title, content }) => {
    try {
      const outputPath = resolveOutputPath(
        filePath.endsWith(".pdf") ? filePath : `${filePath}.pdf`,
      );
      // 排版完成后才写入，失败时保留已有文件。
      const pdf = await renderPdfReport(title, content);
      await fs.promises.writeFile(outputPath, pdf);

      return `PDF 已生成：${outputPath}`;
    } catch (e: any) {
      return `生成 PDF 失败：${e.message}`;
    }
  },
  {
    name: "generate_pdf",
    description:
      "根据标题和 Markdown 正文生成 PDF，支持表格、图文、加粗、列表与来源链接。用 ![图注](图片URL \"来源页面URL\") 嵌入已核对的公开图片，最多 8 张；图片无法获取时保留说明，正文继续生成。宽表格自动横向排版。返回文件路径。",
    schema: toolSchemas.generate_pdf,
  },
);

// ─── PPTX 生成工具 ────────────────────────────────────────────────────────────

export const generatePptxTool = tool(
  async ({ filePath, title, slides }) => {
    try {
      const outputPath = resolveOutputPath(
        filePath.endsWith(".pptx") ? filePath : `${filePath}.pptx`,
      );

      const { activeDeck, writeDeck, issues } = await import('../runtime/presentation/render');
      const prepared = activeDeck.getStore();
      const deck = prepared ?? await reportDeck(title, slides);
      await writeDeck(deck, outputPath, !prepared);
      return ['PPT 已生成：' + outputPath, ...issues(deck)].join('\n');
    } catch (e: any) {
      return `生成 PPT 失败：${e.message}`;
    }
  },
  {
    name: "generate_pptx",
    description:
      "根据标题和 Markdown 内容生成 PowerPoint（.pptx），支持列表、链接和带来源的公开图片。返回生成文件路径。",
    schema: toolSchemas.generate_pptx,
  },
);

export const reportTools: DynamicStructuredTool[] = [
  generatePdfTool,
  generatePptxTool,
];
