const SILICONFLOW_PRICING_URL = 'https://www.siliconflow.cn/pricing'
export const SILICONFLOW_CATALOG_DATE = '2026-12-18'

type Rates = { input?: number; output?: number; cache?: number }

export type SiliconFlowModelInfo = {
  type: string
  context?: number
  capabilities?: string[]
  rates?: Rates
  variablePricing?: '分时计价' | '阶梯计价'
  pricingPage?: true
}

// Checked against the mainland model detail pages and price list. Rates are CNY per million tokens.
const models: Record<string, SiliconFlowModelInfo> = {
  'BAAI/bge-large-en-v1.5': { type: '向量嵌入', rates: { input: 0 }, pricingPage: true },
  'BAAI/bge-large-zh-v1.5': { type: '向量嵌入', rates: { input: 0 }, pricingPage: true },
  'BAAI/bge-m3': { type: '向量嵌入', context: 8192, rates: { input: 0 } },
  'BAAI/bge-reranker-v2-m3': { type: '重排序', context: 8192, rates: { input: 0 } },
  'deepseek-ai/DeepSeek-R1': { type: '对话', context: 163840, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 4, output: 16, cache: 0.4 } },
  'deepseek-ai/DeepSeek-V3': { type: '对话', context: 163840, capabilities: ['工具调用', 'JSON 模式'], rates: { input: 2, output: 8, cache: 0.2 } },
  'deepseek-ai/DeepSeek-V3.2': { type: '对话', context: 163840, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 4, output: 6, cache: 0.4 } },
  'deepseek-ai/DeepSeek-V4-Flash': { type: '对话', context: 1048576, variablePricing: '分时计价', capabilities: ['思考', '工具调用', 'JSON 模式'] },
  'deepseek-ai/DeepSeek-V4-Pro': { type: '对话', context: 1048576, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 12, output: 24, cache: 1 } },
  'deepseek-ai/DeepSeek-V4.1-Flash': { type: '对话', context: 1048576, variablePricing: '分时计价', capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'] },
  'moonshotai/Kimi-K2.7-Code': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], rates: { input: 6.5, output: 27, cache: 1.3 } },
  'PaddlePaddle/PaddleOCR-VL-1.5': { type: '文档识别', rates: { input: 0, output: 0 }, pricingPage: true },
  'Pro/BAAI/bge-m3': { type: '向量嵌入', context: 8192, rates: { input: 0.07 } },
  'Pro/BAAI/bge-reranker-v2-m3': { type: '重排序', context: 8192, rates: { input: 0.07 } },
  'Pro/deepseek-ai/DeepSeek-R1': { type: '对话', context: 163840, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 4, output: 16, cache: 0.4 } },
  'Pro/deepseek-ai/DeepSeek-V3': { type: '对话', context: 163840, capabilities: ['工具调用', 'JSON 模式'], rates: { input: 2, output: 8, cache: 0.2 } },
  'Pro/deepseek-ai/DeepSeek-V3.2': { type: '对话', context: 163840, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 4, output: 6, cache: 0.4 } },
  'Pro/moonshotai/Kimi-K2.6': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], rates: { input: 6.5, output: 27, cache: 1.1 } },
  'Pro/Qwen/Qwen2.5-7B-Instruct': { type: '对话', context: 32768, capabilities: ['工具调用', 'JSON 模式'], rates: { input: 0.35, output: 0.35 } },
  'Qwen/Qwen2.5-7B-Instruct': { type: '对话', context: 32768, capabilities: ['工具调用', 'JSON 模式'], rates: { input: 0, output: 0 } },
  'Qwen/Qwen3.5-27B': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], variablePricing: '阶梯计价' },
  'Qwen/Qwen3.5-35B-A3B': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], variablePricing: '阶梯计价' },
  'Qwen/Qwen3.5-4B': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], rates: { input: 0, output: 0 } },
  'Qwen/Qwen3.5-9B': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], variablePricing: '阶梯计价' },
  'Qwen/Qwen3.8-27B': { type: '对话', context: 262144, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], rates: { input: 3, output: 12 } },
  'tencent/Hunyuan-MT-7B': { type: '对话', rates: { input: 0, output: 0 }, pricingPage: true },
  'THUDM/GLM-4-9B-0414': { type: '对话', context: 32768, capabilities: ['工具调用', 'JSON 模式'], rates: { input: 0, output: 0 } },
  'THUDM/GLM-Z1-9B-0414': { type: '对话', context: 131072, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 0, output: 0 } },
  'zai-org/GLM-5.2': { type: '对话', context: 1048576, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 8, output: 28, cache: 2 } },
  'zai-org/GLM-5.3': { type: '对话', context: 1048576, capabilities: ['思考', '工具调用', 'JSON 模式'], rates: { input: 8, output: 28, cache: 2 } },
  'zai-org/GLM-5.3-Flash': { type: '对话', context: 1048576, capabilities: ['思考', '视觉输入', '工具调用', 'JSON 模式'], rates: { input: 0.8, output: 2.8, cache: 0.23 } },
}

export function isSiliconFlowChina(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl)
    return url.origin === 'https://api.siliconflow.cn' && /^\/(?:v1\/*)?$/.test(url.pathname)
      && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

export function siliconFlowModelInfo(model: string): SiliconFlowModelInfo | undefined {
  return Object.hasOwn(models, model) ? models[model] : undefined
}

export function siliconFlowBilling(info: SiliconFlowModelInfo | undefined): 'free' | 'paid' | 'unknown' {
  if (info?.variablePricing) return 'paid'
  if (!info?.rates) return 'unknown'
  return Object.values(info.rates).some(price => price > 0) ? 'paid' : 'free'
}

export function siliconFlowModelSource(model: string, info: SiliconFlowModelInfo | undefined): string {
  return info && !info.pricingPage
    ? `https://www.siliconflow.cn/models/${encodeURIComponent(model)}`
    : SILICONFLOW_PRICING_URL
}
