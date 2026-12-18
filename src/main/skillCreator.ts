import { z } from 'zod'
import { SKILL_REQUEST_LIMIT, type GeneratedSkillDraft } from '../shared/skillCreator'
import { draftWithChatModel } from './agent'

const instruction = `你负责为当前桌面助手起草一个可复用的技能。根据用户描述推断合理默认值。
只输出一个 JSON 对象，包含 name、description、systemPrompt、keywords 四个字段。
name 是简短、具体的技能名称（2–40 字符，避免空格和 #，可用短横线）。description 用一句话说明适用任务。
systemPrompt 是以后执行技能时使用的 Markdown 指令，写明适用条件、工作步骤和输出要求。只使用用户明确提到或当前任务必需的信息，不依赖未提供的脚本或资料。
keywords 是 0–5 个能明确识别任务的短语。避免“帮我”“分析”等泛词。使用与用户描述相同的语言。`

const draftSchema = z.object({
  name: z.string().trim().min(2).max(40).regex(/^[^\s#]+$/u),
  description: z.string().trim().min(1).max(1024),
  systemPrompt: z.string().trim().min(1).max(16000),
  keywords: z.array(z.string().trim().min(2).max(40)).max(5),
})

export async function generateSkillDraft(request: unknown): Promise<GeneratedSkillDraft> {
  if (typeof request !== 'string' || !request.trim() || request.length > SKILL_REQUEST_LIMIT) {
    throw new Error(`请填写技能需求，最多 ${SKILL_REQUEST_LIMIT} 个字符。`)
  }

  const signal = AbortSignal.timeout(90_000)
  let reply: string
  try {
    reply = await draftWithChatModel(instruction, request.trim(), signal)
  } catch (error) {
    if (signal.aborted) throw new Error('生成技能草稿超时，请重试。')
    throw error
  }

  const text = reply.trim()
  const json = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text)?.[1] ?? text
  try {
    return draftSchema.parse(JSON.parse(json))
  } catch {
    throw new Error('所选模型没有返回有效的技能草稿。请重试，或切换聊天模型后再生成。')
  }
}
