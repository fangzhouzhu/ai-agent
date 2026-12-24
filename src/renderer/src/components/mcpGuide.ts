import type { McpConnection } from '../../../shared/extensions'

type Guide = {
  purpose: string
  example: string
  tools: Record<string, string>
}

// Match the endpoint, never a user-chosen alias. Existing connections only saved tool names.
const guides: Record<string, Guide> = {
  'https://learn.microsoft.com/api/mcp': {
    purpose: '搜索微软技术文档和代码示例',
    example: '查找 Windows 应用签名的官方文档和示例。',
    tools: {
      microsoft_docs_search: '按关键词搜索 Microsoft Learn，查找相关页面和内容摘要。',
      microsoft_docs_fetch: '读取指定 Microsoft Learn 页面，查看完整步骤和参数说明。',
      microsoft_code_sample_search: '查找微软官方代码示例，可按编程语言筛选。',
    },
  },
  'https://mcp.deepwiki.com/mcp': {
    purpose: '了解开源仓库的架构与实现',
    example: '解释 electron/electron 中主进程和渲染进程如何通信。',
    tools: {
      ask_wiki_question: '针对公开仓库提问，了解模块职责、调用关系或实现细节。',
      read_wiki_contents: '读取仓库的 Wiki 正文，深入了解项目设计。',
      read_wiki_structure: '列出仓库的 Wiki 目录，定位感兴趣的模块和章节。',
    },
  },
  'https://mcp.context7.com/mcp': {
    purpose: '查询依赖库的 API 和用法',
    example: '查一下 Electron 的 contextBridge 如何向渲染进程暴露 API。',
    tools: {
      'resolve-library-id': '根据库名和问题查找匹配的库，获取查询文档需要的 ID。',
      'query-docs': '按库 ID 和具体问题检索文档，查看 API 用法与示例代码。',
    },
  },
  'https://mcp.grep.app': {
    purpose: '搜索 GitHub 公开代码',
    example: '在 TypeScript 项目中搜索 contextBridge.exposeInMainWorld 的调用示例。',
    tools: {
      searchGitHub: '按代码片段或正则表达式搜索，可按语言、仓库或文件路径筛选。',
    },
  },
}

export function mcpGuide(server: McpConnection) {
  const guide = guides[server.url.replace(/\/$/, '')]
  const tools = server.tools.map(name => {
    const original = server.toolDescriptions?.[name]
    const summary = guide?.tools[name]
    return {
      name,
      summary: typeof summary === 'string' ? summary : undefined,
      original: typeof original === 'string' ? original : undefined,
    }
  })
  const known = guide && tools.some(tool => tool.summary)
  return {
    purpose: known ? guide.purpose : server.description,
    preview: known ? guide.purpose : server.description || tools.find(tool => tool.original)?.original,
    example: known ? guide.example : undefined,
    tools,
  }
}
