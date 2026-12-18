import { tool, type DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { renderPdfReport } from "../runtime/pdfReport";
import { createPptxReport } from "../runtime/pptxReport";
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
    schema: z.object({
      filePath: z
        .string()
        .describe("PDF 文件的保存路径，例如 C:/reports/股票分析.pdf"),
      title: z.string().describe("报告标题，显示在首页"),
      content: z
        .string()
        .describe("Markdown 正文，支持标题、表格、加粗、列表、引用、代码、链接，以及 ![图注](图片URL \"来源页面URL\") 配图"),
    }),
  },
);

// ─── PPTX 生成工具 ────────────────────────────────────────────────────────────

export const generatePptxTool = tool(
  async ({ filePath, title, slides }) => {
    try {
      const outputPath = resolveOutputPath(
        filePath.endsWith(".pptx") ? filePath : `${filePath}.pptx`,
      );

      const pptx = await createPptxReport(title, slides);
      await pptx.writeFile({ fileName: outputPath });
      return `PPT 已生成：${outputPath}`;
    } catch (e: any) {
      return `生成 PPT 失败：${e.message}`;
    }
  },
  {
    name: "generate_pptx",
    description:
      "根据标题和 Markdown 内容生成 PowerPoint（.pptx），支持列表、链接和带来源的公开图片。返回生成文件路径。",
    schema: z.object({
      filePath: z
        .string()
        .describe("PPTX 文件的保存路径，例如 C:/reports/股票分析.pptx"),
      title: z.string().describe("演示文稿的总标题"),
      slides: z
        .array(
          z.object({
            title: z.string().describe("幻灯片标题"),
            content: z
              .string()
              .describe("幻灯片 Markdown 正文，支持列表、链接和 ![图注](图片URL \"来源页面URL\") 配图"),
          }),
        )
        .min(1)
        .describe("幻灯片数组，每个元素代表一张幻灯片"),
    }),
  },
);

export const reportTools: DynamicStructuredTool[] = [
  generatePdfTool,
  generatePptxTool,
];
