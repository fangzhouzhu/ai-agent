import { tool, type DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { renderPdfReport } from "../runtime/pdfReport";
import PptxGenJS from "pptxgenjs";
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

      const pptx = new PptxGenJS();
      pptx.layout = "LAYOUT_16x9";
      pptx.author = "AI Agent";
      pptx.title = title;

      // ── 封面幻灯片 ────────────────────────────────────────────────────────
      const cover = pptx.addSlide();
      cover.background = { color: "1a2650" };
      cover.addText(title, {
        x: "5%",
        y: "35%",
        w: "90%",
        h: "30%",
        fontSize: 36,
        bold: true,
        color: "FFFFFF",
        align: "center",
        valign: "middle",
        fontFace: "Arial",
      });
      cover.addText(`由 AI Agent 自动生成`, {
        x: "5%",
        y: "70%",
        w: "90%",
        h: "10%",
        fontSize: 14,
        color: "8a9ab8",
        align: "center",
        fontFace: "Arial",
      });

      // ── 内容幻灯片 ────────────────────────────────────────────────────────
      for (const slide of slides) {
        const s = pptx.addSlide();
        s.background = { color: "FFFFFF" };

        // 左侧蓝色装饰条
        s.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 0,
          w: "1%",
          h: "100%",
          fill: { color: "3b82f6" },
          line: { color: "3b82f6" },
        });

        // 幻灯片标题
        s.addText(slide.title, {
          x: "3%",
          y: "5%",
          w: "94%",
          h: "15%",
          fontSize: 22,
          bold: true,
          color: "1a2650",
          fontFace: "Arial",
        });

        // 分隔线
        s.addShape(pptx.ShapeType.line, {
          x: "3%",
          y: "22%",
          w: "94%",
          h: 0,
          line: { color: "3b82f6", width: 1.5 },
        });

        // 内容区：将文本拆成逐行项目符号
        const lines = slide.content
          .split("\n")
          .map((l) => l.replace(/^[-*•]\s*/, "").trim())
          .filter(Boolean);

        const textItems = lines.map((text) => ({
          text: `• ${text}`,
          options: {
            fontSize: 14,
            color: "333333",
            fontFace: "Arial",
            paraSpaceAfter: 6,
          },
        }));

        if (textItems.length > 0) {
          s.addText(textItems, {
            x: "3%",
            y: "26%",
            w: "94%",
            h: "68%",
            valign: "top",
          });
        }
      }

      await pptx.writeFile({ fileName: outputPath });
      return `PPT 已生成：${outputPath}`;
    } catch (e: any) {
      return `生成 PPT 失败：${e.message}`;
    }
  },
  {
    name: "generate_pptx",
    description:
      "根据标题和多张幻灯片内容，生成一份 PowerPoint（.pptx）演示文稿文件。返回生成文件的路径。",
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
              .describe("幻灯片正文，每行一个要点，支持 - 开头的列表格式"),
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
