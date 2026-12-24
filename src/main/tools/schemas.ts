import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { CompatibleToolDefinition } from '../openaiCompatible';

// Keep provider metadata independent of Electron and tool implementations.
export function defineTool(name: string, description: string, schema: z.AnyZodObject): CompatibleToolDefinition {
  const { $schema, ...parameters } = zodToJsonSchema(schema, { $refStrategy: 'none' });
  return { type: 'function', function: { name, description, parameters: parameters as CompatibleToolDefinition['function']['parameters'] } };
}

export const toolSchemas = {
  read_file: z.object({
    filePath: z.string().describe("Absolute or relative path of the file to read."),
    offset: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(1000).optional(),
  }),
  write_file: z.object({
    filePath: z.string().describe("Path of the file to write."),
    content: z.string().describe("Content to write."),
    createOnly: z.boolean().optional().describe('Refuse to overwrite an existing file.'),
    existingOnly: z.boolean().optional().describe('Refuse to create a missing file.'),
  }),
  append_file: z.object({
    filePath: z.string().describe("Path of the file to append to."),
    content: z.string().describe("Content to append."),
  }),
  create_directory: z.object({
    dirPath: z.string().describe("Path of the directory to create."),
  }),
  copy_file: z.object({
    sourcePath: z.string().describe("Current path of the file."),
    destinationPath: z.string().describe("Destination path of the copied file."),
    overwrite: z.boolean().optional().describe("Whether to overwrite the destination if it exists."),
  }),
  list_directory: z.object({
    dirPath: z.string().describe("Directory path to list."),
  }),
  copy_directory: z.object({
    sourcePath: z.string().describe("Current path of the directory."),
    destinationPath: z.string().describe("Destination path of the copied directory."),
    overwrite: z.boolean().optional().describe("Whether to overwrite the destination if it exists."),
  }),
  move_file: z.object({
    sourcePath: z.string().describe("Current path of the file."),
    destinationPath: z.string().describe("Destination path of the file."),
  }),
  move_directory: z.object({
    sourcePath: z.string().describe("Current path of the directory."),
    destinationPath: z.string().describe("Destination path of the directory."),
    overwrite: z.boolean().optional().describe("Whether to overwrite the destination if it exists."),
  }),
  delete_file: z.object({
    filePath: z.string().describe("Path of the file to move to trash."),
  }),
  search_files: z.object({
    dirPath: z.string().describe("Directory path to search."),
    keyword: z.string().describe("Keyword to match in file names."),
  }),
  search_file_content: z.object({
    dirPath: z.string().describe("Directory path to search in."),
    keyword: z.string().describe("Keyword to match in file contents."),
  }),
  read_json: z.object({
    filePath: z.string().describe("Path of the JSON file to read."),
  }),
  write_json: z.object({
    filePath: z.string().describe("Path of the JSON file to write."),
    data: z.unknown().describe("Structured data to serialize as JSON."),
    pretty: z.boolean().optional().describe("Whether to pretty-print JSON. Defaults to true."),
  }),
  file_exists: z.object({
    targetPath: z.string().describe("Path of the local file or directory to check."),
  }),
  path_stat: z.object({
    targetPath: z.string().describe("Path of the local file or directory."),
  }),
  read_csv: z.object({
    filePath: z.string().describe("Path of the CSV file to read."),
    maxRows: z.number().int().min(1).max(100).optional().describe("Maximum number of rows to preview."),
  }),
  insert_into_file: z.object({
    filePath: z.string().describe("Path of the file to edit."),
    text: z.string().describe("Text to insert as a new line."),
    lineNumber: z.number().int().min(1).describe("1-based line number to insert near."),
    position: z.enum(["before", "after"]).describe("Whether to insert before or after the line."),
  }),
  replace_in_file: z.object({
    filePath: z.string().describe("Path of the file to edit."),
    searchText: z.string().describe("Text to search for."),
    replaceText: z.string().describe("Replacement text."),
    replaceAll: z.boolean().optional().describe("Whether to replace all matches. Defaults to false."),
  }),
  replace_regex_in_file: z.object({
    filePath: z.string().describe("Path of the file to edit."),
    pattern: z.string().describe("Regular expression pattern."),
    replaceText: z.string().describe("Replacement text."),
    flags: z.string().optional().describe("Regex flags such as g, i, or m."),
  }),
  make_zip: z.object({
    sourcePath: z.string().describe("Path of the file or directory to compress."),
    zipPath: z.string().describe("Destination path of the zip archive."),
    overwrite: z.boolean().optional().describe("Whether to overwrite an existing zip file."),
  }),
  open_url: z.object({
    url: z.string().describe("HTTP or HTTPS URL to open."),
  }),
  extract_zip: z.object({
    zipPath: z.string().describe("Path of the zip archive to extract."),
    destinationPath: z.string().describe("Destination directory for extracted files."),
    overwrite: z.boolean().optional().describe("Whether to overwrite the destination if it exists."),
  }),
  reveal_in_folder: z.object({
    targetPath: z.string().describe("Path of the local file or directory to reveal."),
  }),
  open_path: z.object({
    targetPath: z.string().describe("Path of the local file or directory to open."),
  }),
  get_os_info: z.object({}),
  get_current_time: z.object({
    timezone: z
      .string()
      .optional()
      .describe("IANA 时区，例如 Asia/Shanghai 或 America/New_York"),
    locale: z.string().optional().describe("语言区域，例如 zh-CN 或 en-US"),
  }),
  calculator: z.object({
    expression: z.string().describe("要计算的数学表达式，例如 (12.5+3)*2^3"),
  }),
  unit_convert: z.object({
    value: z.number().describe("要换算的数值"),
    fromUnit: z
      .string()
      .describe("原始单位，例如 km、m、kg、lb、l、ml、c、f、k"),
    toUnit: z.string().describe("目标单位，例如 mi、cm、g、oz、gal、c、f、k"),
  }),
  clipboard_copy: z.object({
    text: z.string().describe("要复制到系统剪贴板的文本内容"),
  }),
  list_running_apps: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("最多返回多少个应用，默认 20"),
  }),
  list_special_folder: z.object({
    folder: z
      .enum(["desktop", "documents", "downloads", "pictures", "music", "videos"])
      .describe("要查看的系统目录"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("最多返回多少项，默认 50"),
    includeHidden: z.boolean().optional().describe("是否包含隐藏项，默认 false"),
  }),
  generate_pdf: z.object({
    filePath: z
      .string()
      .describe("PDF 文件的保存路径，例如 C:/reports/股票分析.pdf"),
    title: z.string().describe("报告标题，显示在首页"),
    content: z
      .string()
      .describe("Markdown 正文，支持标题、表格、加粗、列表、引用、代码、链接，以及 ![图注](图片URL \"来源页面URL\") 配图"),
  }),
  generate_pptx: z.object({
    filePath: z
      .string()
      .describe("PPTX 文件的保存路径，例如 C:/reports/股票分析.pptx"),
    title: z.string().describe("演示文稿的总标题"),
    slides: z
      .array(
        z.object({
          title: z.string().describe("幻灯片标题"),
          notes: z.string().optional(),
          visual: z.string().optional(),
          layout: z.string().optional(),
          content: z
            .string()
            .describe("幻灯片 Markdown 正文，支持列表、链接和 ![图注](图片URL \"来源页面URL\") 配图"),
        }),
      )
      .min(1)
      .describe("幻灯片数组，每个元素代表一张幻灯片"),
  }),
  web_search: z.object({
    query: z.string().describe("搜索关键词"),
    maxResults: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .describe("返回结果条数，默认 5"),
  }),
  fetch_url: z.object({
    url: z.string().url().describe("要抓取的网页链接"),
    publicOnly: z.boolean().optional(),
    maxLength: z
      .number()
      .int()
      .min(500)
      .max(12000)
      .optional()
      .describe("返回正文最大长度，默认 4000"),
  }),
};
