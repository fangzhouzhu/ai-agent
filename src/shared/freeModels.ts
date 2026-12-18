import { getModelProvider } from './modelProviders'

const zhipu = {
  provider: '智谱 AI',
  keyUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
  pricing: 'https://docs.bigmodel.cn/cn/guide/start/pricing',
  hint: '请使用智谱「模型标准 API」密钥，编程套餐密钥不通用。',
}

export const FREE_MODELS = [
  { ...zhipu, model: 'glm-4.7-flash', label: '智谱 · GLM-4.7-Flash', usage: '中文对话与工具调用' },
  { ...zhipu, model: 'glm-4.6v-flash', label: '智谱 · GLM-4.6V-Flash', usage: '图片理解与文字问答' },
  {
    model: 'openrouter/free', provider: 'OpenRouter', label: 'OpenRouter · 免费路由',
    keyUrl: 'https://openrouter.ai/settings/keys', pricing: 'https://openrouter.ai/collections/free-models',
    usage: '自动选择可用的免费模型', hint: '每次调用的模型可能不同，受平台限额和可用性影响。',
  },
].map(item => ({ ...item, baseUrl: getModelProvider(item.provider)!.baseUrl }))

export type FreeModel = typeof FREE_MODELS[number]
