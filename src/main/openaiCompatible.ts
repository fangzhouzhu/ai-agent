import { createAssistantTextStream, stripPrivateReasoning } from "../shared/assistantText";
import { fetchModelResponse, ModelTransportError, type ModelRetryNotice } from './runtime/modelTransport';
import type { OnlineProviderSettings } from "./storage";
import { requiresThinking, type ThinkingLevel } from "../shared/modelAvailability";

export type CompatibleContentPart =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "image_url";
      image_url: {
        url: string;
      };
    };

export type ImageAttachment = {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  size: number;
  width?: number;
  height?: number;
  source: "paste" | "screenshot" | "generated";
};

export type CompatibleMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | CompatibleContentPart[] | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: CompatibleToolCall[];
  reasoning_content?: string;
};

export type CompatibleToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type CompatibleToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, unknown>;
      required?: string[];
      additionalProperties?: boolean;
    };
  };
};

export const OPENAI_COMPATIBLE_TOOLS: CompatibleToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取本地文件内容。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要读取的文件路径" },
        },
        required: ["filePath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "将内容写入本地文件，如果目录不存在会自动创建。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要写入的文件路径" },
          content: { type: "string", description: "要写入的内容" },
        },
        required: ["filePath", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "append_file",
      description: "向本地文件追加内容。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要追加写入的文件路径" },
          content: { type: "string", description: "要追加的内容" },
        },
        required: ["filePath", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_directory",
      description: "创建本地目录。",
      parameters: {
        type: "object",
        properties: {
          dirPath: { type: "string", description: "要创建的目录路径" },
        },
        required: ["dirPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "copy_file",
      description: "复制本地文件。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "源文件路径" },
          destinationPath: { type: "string", description: "目标文件路径" },
          overwrite: { type: "boolean", description: "目标已存在时是否覆盖" },
        },
        required: ["sourcePath", "destinationPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "copy_directory",
      description: "将授权工作区内的目录递归复制到新目录。目标目录必须不存在，不支持覆盖。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "源目录路径" },
          destinationPath: { type: "string", description: "目标目录路径" },
          overwrite: { type: "boolean", description: "目标已存在时是否覆盖" },
        },
        required: ["sourcePath", "destinationPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_directory",
      description: "列出指定目录下的文件和子目录。",
      parameters: {
        type: "object",
        properties: {
          dirPath: { type: "string", description: "目录路径" },
        },
        required: ["dirPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_json",
      description: "读取并解析本地 JSON 文件。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要读取的 JSON 文件路径" },
        },
        required: ["filePath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_csv",
      description: "读取本地 CSV 文件预览。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要读取的 CSV 文件路径" },
          maxRows: { type: "number", description: "最多预览多少行" },
        },
        required: ["filePath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_exists",
      description: "检查本地文件或目录是否存在。",
      parameters: {
        type: "object",
        properties: {
          targetPath: { type: "string", description: "要检查的本地路径" },
        },
        required: ["targetPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "path_stat",
      description: "读取本地文件或目录的元数据。",
      parameters: {
        type: "object",
        properties: {
          targetPath: { type: "string", description: "要查看的本地路径" },
        },
        required: ["targetPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_json",
      description: "将结构化数据写入本地 JSON 文件。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要写入的 JSON 文件路径" },
          data: { description: "要序列化为 JSON 的结构化数据" },
          pretty: { type: "boolean", description: "是否格式化输出 JSON" },
        },
        required: ["filePath", "data"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "insert_into_file",
      description: "在本地文本文件指定行前后插入内容。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要编辑的文件路径" },
          text: { type: "string", description: "要插入的文本" },
          lineNumber: { type: "number", description: "行号，从 1 开始" },
          position: {
            type: "string",
            enum: ["before", "after"],
            description: "插入到该行之前或之后",
          },
        },
        required: ["filePath", "text", "lineNumber", "position"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "make_zip",
      description: "将本地文件或目录压缩为 zip 文件。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "要压缩的文件或目录路径" },
          zipPath: { type: "string", description: "zip 文件输出路径" },
          overwrite: { type: "boolean", description: "目标 zip 已存在时是否覆盖" },
        },
        required: ["sourcePath", "zipPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_url",
      description: "在系统默认浏览器中打开 URL。",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "要打开的 http 或 https 链接" },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "extract_zip",
      description: "将 zip 文件安全解压到授权工作区内的新目录。目标目录必须不存在，不支持覆盖。",
      parameters: {
        type: "object",
        properties: {
          zipPath: { type: "string", description: "要解压的 zip 文件路径" },
          destinationPath: { type: "string", description: "解压输出目录路径" },
          overwrite: { type: "boolean", description: "兼容旧参数，已有目录始终拒绝覆盖，请指定新目录" },
        },
        required: ["zipPath", "destinationPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "move_file",
      description: "移动或重命名本地文件。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "源文件路径" },
          destinationPath: { type: "string", description: "目标文件路径" },
        },
        required: ["sourcePath", "destinationPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "move_directory",
      description: "移动或重命名授权工作区内的目录。目标目录必须不存在，不支持覆盖。",
      parameters: {
        type: "object",
        properties: {
          sourcePath: { type: "string", description: "源目录路径" },
          destinationPath: { type: "string", description: "目标目录路径" },
          overwrite: { type: "boolean", description: "目标已存在时是否覆盖" },
        },
        required: ["sourcePath", "destinationPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "删除指定路径的文件。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要删除的文件路径" },
        },
        required: ["filePath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_in_file",
      description: "用包含上下文的唯一匹配片段替换本地文件内容；不要仅凭 Input 等组件名定位。多处匹配需明确设置 replaceAll。代码编辑前校验语法。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要编辑的文件路径" },
          searchText: { type: "string", description: "要查找的文本" },
          replaceText: { type: "string", description: "替换成的文本" },
          replaceAll: { type: "boolean", description: "是否替换全部匹配项" },
        },
        required: ["filePath", "searchText", "replaceText"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_regex_in_file",
      description: "用正则表达式替换本地文本文件内容。",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "要编辑的文件路径" },
          pattern: { type: "string", description: "正则表达式" },
          replaceText: { type: "string", description: "替换文本" },
          flags: { type: "string", description: "正则标志，如 g、i、m" },
        },
        required: ["filePath", "pattern", "replaceText"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description: "在指定目录中按文件名关键词搜索文件。",
      parameters: {
        type: "object",
        properties: {
          dirPath: { type: "string", description: "要搜索的目录路径" },
          keyword: { type: "string", description: "文件名关键词" },
        },
        required: ["dirPath", "keyword"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_file_content",
      description: "在指定目录中按文本内容搜索文件，并返回匹配行。",
      parameters: {
        type: "object",
        properties: {
          dirPath: { type: "string", description: "要搜索的目录路径" },
          keyword: { type: "string", description: "文件内容关键字" },
        },
        required: ["dirPath", "keyword"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_path",
      description: "打开本地文件或目录。",
      parameters: {
        type: "object",
        properties: {
          targetPath: { type: "string", description: "要打开的本地文件或目录路径" },
        },
        required: ["targetPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "reveal_in_folder",
      description: "在系统资源管理器中定位本地文件或目录。",
      parameters: {
        type: "object",
        properties: {
          targetPath: { type: "string", description: "要定位的本地文件或目录路径" },
        },
        required: ["targetPath"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_current_time",
      description: "获取当前日期和时间，可指定时区和语言区域。",
      parameters: {
        type: "object",
        properties: {
          timezone: { type: "string", description: "时区，例如 Asia/Shanghai" },
          locale: { type: "string", description: "语言区域，例如 zh-CN" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculator",
      description: "计算数学表达式。",
      parameters: {
        type: "object",
        properties: {
          expression: { type: "string", description: "数学表达式" },
        },
        required: ["expression"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "unit_convert",
      description: "单位换算，支持长度、重量、体积和温度。",
      parameters: {
        type: "object",
        properties: {
          value: { type: "number", description: "要换算的数值" },
          fromUnit: { type: "string", description: "原始单位" },
          toUnit: { type: "string", description: "目标单位" },
        },
        required: ["value", "fromUnit", "toUnit"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "clipboard_copy",
      description: "将文本复制到系统剪贴板。",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "要复制的文本" },
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description: "联网搜索公开网页信息。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "搜索关键词" },
          maxResults: { type: "number", description: "返回结果条数" },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_weather_current",
      description: "查询指定地点的当前天气情况。",
      parameters: {
        type: "object",
        properties: {
          location: { type: "string", description: "地点名称" },
        },
        required: ["location"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description: "抓取网页标题、正文摘要和带来源的图片候选。选用图片前需核对图意与正文的对应关系。",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "网页链接" },
          maxLength: { type: "number", description: "返回正文最大长度" },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "currency_convert",
      description: "进行货币汇率换算。",
      parameters: {
        type: "object",
        properties: {
          amount: { type: "number", description: "金额" },
          fromCurrency: { type: "string", description: "原始货币代码" },
          toCurrency: { type: "string", description: "目标货币代码" },
        },
        required: ["amount", "fromCurrency", "toCurrency"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_pdf",
      description:
        "根据标题和 Markdown 正文生成图文 PDF 报告，支持表格、图片、加粗和来源链接，返回文件路径。",
      parameters: {
        type: "object",
        properties: {
          filePath: {
            type: "string",
            description: "PDF 文件保存路径，例如 C:/reports/股票分析.pdf",
          },
          title: { type: "string", description: "报告标题" },
          content: {
            type: "string",
            description:
              "Markdown 正文，支持标题、表格、列表，以及 ![准确图注](已核对的图片URL \"来源页面URL\") 配图，最多 8 张。",
          },
        },
        required: ["filePath", "title", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_pptx",
      description:
        "根据标题和多张幻灯片内容生成 PowerPoint（.pptx）演示文稿，返回生成文件的路径。",
      parameters: {
        type: "object",
        properties: {
          filePath: {
            type: "string",
            description: "PPTX 文件保存路径，例如 C:/reports/股票分析.pptx",
          },
          title: { type: "string", description: "演示文稿总标题" },
          slides: {
            type: "array",
            description: "幻灯片数组，每个元素代表一张幻灯片",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "幻灯片标题" },
                content: {
                  type: "string",
                  description: "幻灯片正文，每行一个要点，支持 - 开头的行",
                },
              },
              required: ["title", "content"],
              additionalProperties: false,
            },
          },
        },
        required: ["filePath", "title", "slides"],
        additionalProperties: false,
      },
    },
  },
];

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function limitMessages(
  messages: CompatibleMessage[],
  maxNonSystemMessages = 8,
): CompatibleMessage[] {
  const systemMessages = messages.filter((item) => item.role === "system");
  const nonSystemMessages = messages.filter((item) => item.role !== "system");

  if (nonSystemMessages.length <= maxNonSystemMessages) {
    return messages;
  }

  const containsToolChain = nonSystemMessages.some(
    (item) =>
      item.role === "tool" ||
      (item.role === "assistant" && item.tool_calls?.length),
  );

  if (containsToolChain) {
    return messages;
  }

  return [...systemMessages, ...nonSystemMessages.slice(-maxNonSystemMessages)];
}

function getProviderHint(settings: OnlineProviderSettings): string {
  return `${settings.provider || ""} ${settings.baseUrl || ""}`.toLowerCase();
}

function resolveZhipuThinking(
  model: string,
  thinkingLevel: ThinkingLevel | undefined,
): { thinking?: { type: string }; reasoning_effort?: 'low' | 'high' | 'max' } {
  if (requiresThinking(model)) {
    const effort = thinkingLevel === 'high' || thinkingLevel === 'max' ? thinkingLevel : 'low';
    return { thinking: { type: 'enabled' }, reasoning_effort: effort };
  }
  if (thinkingLevel && thinkingLevel !== 'auto') return { thinking: { type: thinkingLevel } };
  return /flash/i.test(model) ? {} : { thinking: { type: 'disabled' } };
}

function ensureOnlineSettings(
  settings: OnlineProviderSettings,
  model?: string,
): {
  baseUrl: string;
  apiKey: string;
  model: string;
} {
  const baseUrl = normalizeBaseUrl(settings.baseUrl || "");
  const apiKey = (settings.apiKey || "").trim();
  const resolvedModel = (model || "").trim();

  if (!baseUrl) {
    throw new Error("在线模型未配置 Base URL");
  }
  if (!apiKey) {
    throw new Error("在线模型未配置 API Key");
  }
  if (!resolvedModel) {
    throw new Error("在线模型名称为空，请先在设置中填写模型名");
  }

  return { baseUrl, apiKey, model: resolvedModel };
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
}

function getCompatibleTextContent(
  content?: string | CompatibleContentPart[] | null,
): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

async function extractErrorMessage(response: Response): Promise<string> {
  const raw = await response.text();
  try {
    const data = JSON.parse(raw) as {
      error?: { message?: string; code?: string };
      message?: string;
    };
    const detail = data.error?.message || data.message;
    return ['HTTP ' + response.status, data.error?.code, detail].filter(Boolean).join(' · ');
  } catch {
    return raw || `HTTP ${response.status}`;
  }
}

function coerceInlineArgumentValue(rawValue: string): unknown {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";

  const unquoted = trimmed.replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (/^-?\d+(\.\d+)?$/.test(unquoted)) {
    return Number(unquoted);
  }
  if (/^(true|false)$/i.test(unquoted)) {
    return /^true$/i.test(unquoted);
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return unquoted;
  }
}

function parseInlineTaggedToolCalls(
  content: string,
): {
  sanitizedContent: string;
  toolCalls: CompatibleToolCall[];
} {
  if (!content) {
    return { sanitizedContent: "", toolCalls: [] };
  }

  const visible = stripPrivateReasoning(content);
  const toolCalls = [
    ...visible.matchAll(/<tool_call>([\s\S]*?)<\/tool_call>/gi),
  ]
    .map((match, index) => {
      const block = match[1]?.trim() || "";
      const toolName = block.match(/^([a-zA-Z0-9_-]+)/)?.[1]?.trim() || "";

      if (!toolName) {
        return null;
      }

      const args: Record<string, unknown> = {};
      const argMatches = block.matchAll(
        /<arg_key>([\s\S]*?)<\/arg_key>\s*<arg_value>([\s\S]*?)<\/arg_value>/gi,
      );

      for (const argMatch of argMatches) {
        const key = argMatch[1]?.trim();
        if (!key) continue;
        args[key] = coerceInlineArgumentValue(argMatch[2] || "");
      }

      return {
        id: `inline-tool-${Date.now()}-${index}`,
        type: "function" as const,
        function: {
          name: toolName,
          arguments: JSON.stringify(args),
        },
      };
    })
    .filter((item): item is CompatibleToolCall => Boolean(item));

  const sanitizedContent = visible
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { sanitizedContent, toolCalls };
}

function withProviderErrorHint(
  message: string,
  settings: OnlineProviderSettings,
  model: string,
): string {
  const providerHint = getProviderHint(settings);
  const isZhipu =
    /智谱|zhipu|bigmodel/.test(providerHint);
  const balanceLikeError =
    /(余额不足|insufficient\s*balance|quota|bill|credit)/i.test(message);

  if (isZhipu && balanceLikeError) {
    return `${message}\n提示：智谱在 Agent 模式下会附带工具描述和上下文，消耗会比普通聊天高。建议优先将 Agent 模型切换为 \`glm-4-flash\` 或 \`glm-4-air\`，避免使用 \`glm-4-plus\` 这类更高成本模型。`;
  }

  return message;
}

async function tryFetchBalance(
  settings: OnlineProviderSettings,
  headers: Record<string, string>,
): Promise<string> {
  const providerHint =
    `${settings.provider || ""} ${settings.baseUrl || ""}`.toLowerCase();

  if (providerHint.includes("openrouter")) {
    try {
      const baseUrl = normalizeBaseUrl(settings.baseUrl || "");
      const response = await fetch(`${baseUrl}/credits`, {
        method: "GET",
        headers,
      });

      if (!response.ok) {
        return "余额接口暂不可用";
      }

      const data = (await response.json()) as {
        data?: {
          total_credits?: number;
          total_usage?: number;
        };
      };

      const total = data.data?.total_credits;
      const used = data.data?.total_usage;
      if (typeof total === "number" && typeof used === "number") {
        const remain = Math.max(total - used, 0);
        return `约 $${remain.toFixed(2)}（总额 $${total.toFixed(2)}）`;
      }

      return "已连接，但未返回余额数据";
    } catch {
      return "余额查询失败";
    }
  }

  return "当前服务暂不支持自动查询余额";
}

/** Catch invalid tool chains before an expensive provider request. */
export function assertCompatibleToolHistory(messages: CompatibleMessage[]): void {
  const pending = new Set<string>();
  for (const message of messages) {
    if (message.role === 'tool') {
      if (!message.tool_call_id || !pending.delete(message.tool_call_id)) throw new Error('工具历史无效：结果缺少匹配的 tool_calls，请重新运行任务。');
      continue;
    }
    if (pending.size) throw new Error('工具历史无效：尚有工具调用未返回结果，请重新运行任务。');
    for (const call of message.tool_calls ?? []) {
      if (message.role !== 'assistant' || !call.id || pending.has(call.id)) throw new Error('工具历史无效：调用 ID 缺失或重复。');
      pending.add(call.id);
    }
  }
  if (pending.size) throw new Error('工具历史无效：工具调用与结果不完整。');
}

type ProjectProgress = (characters: number, publicContent?: string) => void;

export type CompatibleResponseMetadata = {
  actualModel?: string;
  actualProvider?: string;
  responseId?: string;
  nativeFinishReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
};

type CompletionMetadata = {
  id?: string;
  model?: string;
  provider?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  } | null;
};

function readCompletionMetadata(event: CompletionMetadata, nativeFinishReason?: string): CompatibleResponseMetadata {
  return {
    actualModel: event.model,
    actualProvider: event.provider,
    responseId: event.id,
    nativeFinishReason,
    inputTokens: event.usage?.prompt_tokens,
    outputTokens: event.usage?.completion_tokens,
    reasoningTokens: event.usage?.completion_tokens_details?.reasoning_tokens,
    totalTokens: event.usage?.total_tokens,
  };
}

async function readProjectStream(
  response: Response, progress: ProjectProgress, onContent?: (text: string) => void, collectMetadata = false,
) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '', content = '';
  let reasoningContent = '', argumentLength = 0;
  let finishReason: string | undefined;
  const metadata: CompatibleResponseMetadata = {};
  let usageDeadline: ReturnType<typeof setTimeout> | undefined;
  const calls = new Map<number, CompatibleToolCall>();
  const complete = () => ({
    content, finishReason, reasoningContent, metadata,
    toolCalls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call),
  });
  try {
    while (true) {
      const { done, value } = await reader.read().catch(error => {
        if (!finishReason) throw error;
        return { done: true, value: undefined };
      });
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        if (payload === '[DONE]') return complete();
        let event;
        try { event = JSON.parse(payload); }
        catch { throw new ModelTransportError('模型服务返回了无法读取的流式数据。', false, 'STREAM_INVALID_DATA'); }
        const choice = event.choices?.[0];
        if (event.error || choice?.finish_reason === 'error') {
          throw new ModelTransportError('模型服务在生成中返回错误，请检查服务状态。', false, 'STREAM_ERROR');
        }
        if (collectMetadata) {
          const reported = readCompletionMetadata(event, choice?.native_finish_reason);
          for (const key of Object.keys(reported) as Array<keyof CompatibleResponseMetadata>) {
            const value = reported[key];
            if (typeof value === 'string' || Number.isSafeInteger(value)) Object.assign(metadata, { [key]: value });
          }
        }
        if (finishReason) {
          if (event.usage) return complete();
          continue;
        }
        const delta = choice?.delta;
        for (const fragment of delta?.tool_calls ?? []) {
          const index = fragment.index ?? 0;
          if (!Number.isInteger(index) || index < 0 || index >= 32) throw new Error('模型返回的工具序号无效。');
          const call: CompatibleToolCall = calls.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (fragment.id) call.id = fragment.id;
          call.function.name += fragment.function?.name ?? '';
          const args = fragment.function?.arguments ?? '';
          call.function.arguments += args;
          argumentLength += args.length;
          calls.set(index, call);
        }
        if (typeof delta?.content === 'string') {
          content += delta.content;
          onContent?.(delta.content);
        }
        reasoningContent += delta?.reasoning_content || delta?.reasoning || '';
        if (delta?.content || delta?.reasoning_content || delta?.reasoning || delta?.tool_calls?.length) progress(content.length + argumentLength, content);
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
          if (!collectMetadata || event.usage) return complete();
          // Some providers send usage in a separate SSE frame after finish_reason.
          usageDeadline = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 1500);
        }
      }
      if (done) {
        if (finishReason) return complete();
        throw new ModelTransportError('模型连接在输出完成前中断。', false, 'STREAM_DISCONNECTED');
      }
    }
  } finally {
    clearTimeout(usageDeadline);
    void reader.cancel().catch(() => undefined);
  }
}

export async function invokeOpenAICompatibleChat(options: {
  onContent?: (text: string) => void;
  settings: OnlineProviderSettings;
  model: string;
  messages: CompatibleMessage[];
  tools?: CompatibleToolDefinition[];
  maxTokens?: number;
  preserveMessages?: boolean;
  thinkingLevel?: ThinkingLevel;
  onProjectProgress?: ProjectProgress;
  onRetry?: (notice: ModelRetryNotice) => void;
  signal?: AbortSignal;
}): Promise<{ content: string; toolCalls: CompatibleToolCall[]; finishReason?: string; reasoningContent?: string; metadata?: CompatibleResponseMetadata }> {
  const { settings, model, messages, tools, signal } = options;
  assertCompatibleToolHistory(messages);
  const resolved = ensureOnlineSettings(settings, model);
  const hasTools = Boolean(tools && tools.length > 0);
  const hasActiveToolMessages = messages.some(
    (item) =>
      item.role === "tool" ||
      (item.role === "assistant" && item.tool_calls?.length),
  );
  const trimmedMessages = hasActiveToolMessages || options.preserveMessages
    ? messages
    : limitMessages(messages, hasTools ? 8 : 10);
  const providerHint = getProviderHint(settings);
  // Synthetic tool history and older saved replies have no model reasoning.
  // DeepSeek still requires the field to be present when tools are enabled.
  const directProject = Boolean(options.onProjectProgress) &&
    /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(resolved.baseUrl) && /^deepseek-(?:flash|v4-(?:pro|flash))$/i.test(resolved.model);
  const requestMessages = hasTools && !directProject && /deepseek/i.test(`${providerHint} ${resolved.model}`)
    ? trimmedMessages.map(message => message.role === "assistant"
      ? { ...message, reasoning_content: message.reasoning_content ?? "" }
      : message)
    : trimmedMessages;
  const isZhipu =
    providerHint.includes("智谱") || providerHint.includes("bigmodel");
  const defaultMaxTokens = options.onContent
    ? (isZhipu ? 4096 : 8192)
    : hasTools ? (isZhipu ? 1024 : 1400) : isZhipu ? 1200 : 1800;
  const maxTokens = options.maxTokens === undefined || !Number.isFinite(options.maxTokens)
    ? defaultMaxTokens : Math.max(512, Math.min(16384, Math.floor(options.maxTokens)));

  const response = await fetchModelResponse(`${resolved.baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(resolved.apiKey),
    body: JSON.stringify({
      model: resolved.model,
      messages: requestMessages,
      tools,
      tool_choice: hasTools ? "auto" : undefined,
      ...(isZhipu
        ? resolveZhipuThinking(resolved.model, options.thinkingLevel)
        : directProject ? { thinking: { type: 'disabled' } } : {}),
      stream: Boolean(options.onProjectProgress || options.onContent),
      stream_options: options.onProjectProgress && /^https:\/\/(?:openrouter\.ai|api\.openai\.com)(?:\/|$)/i.test(resolved.baseUrl)
        ? { include_usage: true }
        : undefined,
      ...(/^(?:o[134]|gpt-5)(?:-|$)/i.test(resolved.model)
        ? { max_completion_tokens: maxTokens }
        : { max_tokens: maxTokens, temperature: 0.2 }),
    }),
    signal,
  }, options.onRetry, Boolean(options.onProjectProgress || options.onContent));

  if (!response.ok) {
    throw new ModelTransportError(
      withProviderErrorHint(
        await extractErrorMessage(response),
        settings,
        resolved.model,
      ),
      [408, 429, 500, 502, 503, 504].includes(response.status),
      `HTTP_${response.status}`,
    );
  }

  if (options.onContent && response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    return readProjectStream(response, () => {}, options.onContent);
  }
  if (options.onProjectProgress && response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    return readProjectStream(response, options.onProjectProgress, undefined, true);
  }
  const data = (await response.json()) as CompletionMetadata & {
    choices?: Array<{
      finish_reason?: string;
      native_finish_reason?: string;
      message?: {
        content?: string | null;
        reasoning_content?: string;
        tool_calls?: CompatibleToolCall[];
      };
    }>;
  };

  const message = data.choices?.[0]?.message;
  const parsed = parseInlineTaggedToolCalls(
    getCompatibleTextContent(message?.content),
  );

  return {
    content: parsed.sanitizedContent,
    reasoningContent: message?.reasoning_content,
    finishReason: data.choices?.[0]?.finish_reason,
    metadata: options.onProjectProgress ? readCompletionMetadata(data, data.choices?.[0]?.native_finish_reason) : undefined,
    toolCalls:
      message?.tool_calls && message.tool_calls.length > 0
        ? message.tool_calls
        : parsed.toolCalls,
  };
}

export async function streamOpenAICompatibleChat(options: {
  settings: OnlineProviderSettings;
  model: string;
  messages: CompatibleMessage[];
  onToken: (token: string) => void;
  thinkingLevel?: ThinkingLevel;
  signal?: AbortSignal;
  onRetry?: (notice: ModelRetryNotice) => void;
}): Promise<string> {
  const { settings, model, messages, onToken, signal } = options;
  const resolved = ensureOnlineSettings(settings, model);
  const providerHint = getProviderHint(settings);
  const isZhipu =
    /智谱|zhipu|bigmodel/.test(providerHint);
  const trimmedMessages = limitMessages(messages, 10);
  const isReasoningModel = /^(?:o[134]|gpt-5)(?:-|$)/i.test(resolved.model);
  const maxTokens = isZhipu ? 4096 : 8192;

  const response = await fetchModelResponse(`${resolved.baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(resolved.apiKey),
    body: JSON.stringify({
      model: resolved.model,
      messages: trimmedMessages,
      ...(isZhipu ? resolveZhipuThinking(resolved.model, options.thinkingLevel) : {}),
      stream: true,
      ...(isReasoningModel
        ? { max_completion_tokens: maxTokens }
        : { max_tokens: maxTokens, temperature: 0.3 }),
    }),
    signal,
  }, options.onRetry, true);
  if (!response.ok) {
    throw new ModelTransportError(
      withProviderErrorHint(await extractErrorMessage(response), settings, resolved.model), false, `HTTP_${response.status}`,
    );
  }

  const text = createAssistantTextStream(onToken);
  let finishReason: string | undefined;
  if (!response.body || response.headers.get('content-type')?.includes('application/json')) {
    const data = await response.json().catch(error => {
      if (error instanceof SyntaxError) {
        throw new ModelTransportError('模型服务返回了无法读取的响应。', false, 'STREAM_INVALID_DATA');
      }
      throw error;
    });
    const choice = data.choices?.[0];
    text.append(getCompatibleTextContent(choice?.message?.content));
    finishReason = choice?.finish_reason;
  } else {
    ({ finishReason } = await readProjectStream(response, () => {}, text.append));
  }
  return text.finish(finishReason === 'length' || finishReason === 'max_tokens');
}

export function buildCompatibleUserContent(
  text: string,
  attachments: ImageAttachment[] = [],
): string | CompatibleContentPart[] {
  const normalizedText = text.trim();
  const imageParts = attachments
    .filter((attachment) => attachment.dataUrl.startsWith("data:image/"))
    .map((attachment) => ({
      type: "image_url" as const,
      image_url: {
        url: attachment.dataUrl,
      },
    }));

  if (imageParts.length === 0) {
    return normalizedText;
  }

  const parts: CompatibleContentPart[] = [];
  if (normalizedText) {
    parts.push({
      type: "text",
      text: normalizedText,
    });
  }

  parts.push(...imageParts);
  return parts;
}

export async function readCompatibleModelList(
  endpoint: string,
  firstPage: Response,
  init: RequestInit,
): Promise<Map<string, Record<string, unknown>>> {
  const models = new Map<string, Record<string, unknown>>();
  const cursors = new Set<string>();
  let page = firstPage;
  for (let index = 0; ; index++) {
    const payload = await page.json();
    const data = (Array.isArray(payload) ? { data: payload } : payload) as {
      data?: Array<Record<string, unknown>>;
      has_more?: boolean;
      last_id?: unknown;
    };
    if (!data || !Array.isArray(data.data)) throw new Error('接口未返回有效的模型列表。');
    for (const item of data.data) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (id && !models.has(id)) models.set(id, item);
    }
    if (data.has_more !== true) return models;
    const cursor = typeof data.last_id === 'string' ? data.last_id : data.data.at(-1)?.id;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor) || index >= 99) throw new Error('模型列表分页未能完整读取，请重试或检查接口的分页响应。');
    cursors.add(cursor);
    const nextPage = new URL(endpoint);
    nextPage.searchParams.set('after', cursor);
    page = await fetch(nextPage.toString(), init);
    if (!page.ok) throw new Error(`获取后续模型列表失败（HTTP ${page.status}）：${await extractErrorMessage(page)}`);
  }
}

export async function testOpenAICompatibleApi(options: {
  settings: OnlineProviderSettings;
  model?: string;
}): Promise<{
  ok: boolean;
  message: string;
  models: string[];
  latencyMs?: number;
  balanceInfo?: string;
  testedAt?: number;
}> {
  const { settings, model } = options;
  const baseUrl = normalizeBaseUrl(settings.baseUrl || "");
  const apiKey = (settings.apiKey || "").trim();

  if (!baseUrl) {
    return { ok: false, message: "请先填写 Base URL", models: [] };
  }
  if (!apiKey) {
    return { ok: false, message: "请先填写 API Key", models: [] };
  }

  const headers = buildHeaders(apiKey);

  try {
    const startedAt = Date.now();
    const signal = AbortSignal.timeout(30_000);
    const response = await fetch(`${baseUrl}/models`, {
      headers,
      method: "GET",
      signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (response.ok) {
      const models = [...(await readCompatibleModelList(`${baseUrl}/models`, response, { headers, method: 'GET', signal })).keys()];

      return {
        ok: true,
        message:
          models.length > 0
            ? `API 连通正常，已获取 ${models.length} 个模型。`
            : "API 连通正常，但未返回模型列表。",
        models,
        latencyMs: Date.now() - startedAt,
        testedAt: Date.now(),
      };
    }

    const fallbackModel = (model || "").trim();
    if (!fallbackModel) {
      return {
        ok: false,
        message: `获取模型列表失败（HTTP ${response.status}）：${await extractErrorMessage(response)}`,
        models: [],
        latencyMs,
        testedAt: Date.now(),
      };
    }

    const chatStartedAt = Date.now();
    const chatResponse = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: fallbackModel,
        messages: [{ role: "user", content: "Reply with OK only." }],
        stream: false,
        max_tokens: 8,
      }),
    });
    const chatLatency = Date.now() - chatStartedAt;

    if (!chatResponse.ok) {
      return {
        ok: false,
        message: await extractErrorMessage(chatResponse),
        models: [],
        latencyMs: chatLatency,
        testedAt: Date.now(),
      };
    }

    const balanceInfo = await tryFetchBalance(settings, headers);

    return {
      ok: true,
      message: `API 连通正常，模型 ${fallbackModel} 可访问。`,
      models: [fallbackModel],
      latencyMs: chatLatency,
      balanceInfo,
      testedAt: Date.now(),
    };
  } catch (error: any) {
    return {
      ok: false,
      message: error?.message || "API 测试失败",
      models: [],
      testedAt: Date.now(),
    };
  }
}

export async function generateOpenAICompatibleImage(options: {
  settings: OnlineProviderSettings;
  model: string;
  prompt: string;
  size?: string;
}): Promise<{ images: ImageAttachment[]; revisedPrompt?: string }> {
  const { settings, model, prompt, size = "1024x1024" } = options;
  const resolved = ensureOnlineSettings(settings, model);
  const response = await fetch(`${resolved.baseUrl}/images/generations`, {
    method: "POST",
    headers: buildHeaders(resolved.apiKey),
    body: JSON.stringify({
      model: resolved.model,
      prompt,
      size,
      response_format: "b64_json",
    }),
  });

  if (!response.ok) {
    const detail = withProviderErrorHint(await extractErrorMessage(response), settings, resolved.model);
    throw new Error(`图片生成接口请求失败（HTTP ${response.status}）：${detail}。请确认服务商和所选模型支持图片生成接口。`);
  }

  const data = (await response.json()) as {
    data?: Array<{
      url?: string;
      b64_json?: string;
      revised_prompt?: string;
    }>;
  };

  const images: ImageAttachment[] = [];
  for (const [index, item] of (data.data ?? []).entries()) {
    const dataUrl = item.b64_json
      ? `data:image/png;base64,${item.b64_json}`
      : item.url || "";
    if (!dataUrl) continue;

    images.push({
      id: `generated-${Date.now()}-${index}`,
      name: `generated-${index + 1}.png`,
      mimeType: "image/png",
      dataUrl,
      size: item.b64_json ? item.b64_json.length : dataUrl.length,
      source: "generated",
    });
  }

  return {
    images,
    revisedPrompt: data.data?.find((item) => item.revised_prompt)?.revised_prompt,
  };
}
