export type ModelProviderDefinition = {
  id: string
  label: string
  baseUrl: string
  logo: string
  aliases?: string[]
  hint?: string
  documentation?: string
}

// Presets use the OpenAI-compatible API roots, never native protocol endpoints.
export const MODEL_PROVIDERS: ModelProviderDefinition[] = [
  { id: 'OpenAI', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', logo: 'openai' },
  { id: 'ChatGPT Plan', label: 'OpenAI · ChatGPT 订阅', baseUrl: 'https://api.openai.com/v1', logo: 'openai', hint: '使用已授权的 ChatGPT 订阅额度，不使用 API Key。' },
  { id: 'DeepSeek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', logo: 'deepseek' },
  { id: 'Moonshot', label: 'Moonshot · Kimi', baseUrl: 'https://api.moonshot.cn/v1', logo: 'moonshot' },
  { id: 'SiliconFlow', label: 'SiliconFlow · 硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', logo: 'siliconflow' },
  { id: '智谱 AI', label: '智谱 AI', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', logo: 'zhipu', aliases: ['zhipu'] },
  { id: '阿里百炼', label: '阿里百炼 · 通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', logo: 'qwen', aliases: ['qwen', 'dashscope'], hint: '默认使用北京地域地址；其他地域或工作空间请替换为控制台提供的地址，API Key 需与地域对应。', documentation: 'https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope' },
  { id: 'Gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', logo: 'gemini', documentation: 'https://ai.google.dev/gemini-api/docs/openai' },
  { id: 'xAI', label: 'xAI · Grok', baseUrl: 'https://api.x.ai/v1', logo: 'grok', aliases: ['grok'], documentation: 'https://docs.x.ai/docs/overview' },
  { id: 'Groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', logo: 'groq', documentation: 'https://console.groq.com/docs/openai' },
  { id: 'Mistral', label: 'Mistral AI', baseUrl: 'https://api.mistral.ai/v1', logo: 'mistral', documentation: 'https://docs.mistral.ai/api/endpoint/models' },
  { id: 'OpenRouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', logo: 'openrouter' },
  { id: 'Custom', label: '自定义（OpenAI 兼容）', baseUrl: '', logo: 'custom' },
]

export function getModelProvider(value: string): ModelProviderDefinition | undefined {
  const normalize = (value: string) => value.toLowerCase().replace(/\s/g, '')
  const key = normalize(value)
  return MODEL_PROVIDERS.find(provider => [provider.id, provider.label, ...(provider.aliases ?? [])].some(name => normalize(name) === key))
}
