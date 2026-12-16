import React from 'react'
import AppIcon from './AppIcon'
import openai from '../assets/providers/openai.svg'
import deepseek from '../assets/providers/deepseek-color.svg'
import moonshot from '../assets/providers/moonshot.svg'
import siliconflow from '../assets/providers/siliconcloud-color.svg'
import zhipu from '../assets/providers/zhipu-color.svg'
import openrouter from '../assets/providers/openrouter.svg'
import ollama from '../assets/providers/ollama.svg'
import qwen from '../assets/providers/qwen-color.svg'
import gemini from '../assets/providers/gemini-color.svg'
import grok from '../assets/providers/grok.svg'
import groq from '../assets/providers/groq.svg'
import mistral from '../assets/providers/mistral-color.svg'
import { getModelProvider } from '../../../shared/modelProviders'

const logos: Record<string, string> = { openai, deepseek, moonshot, siliconflow, zhipu, openrouter, ollama, qwen, gemini, grok, groq, mistral }

export default function ProviderIcon({ provider, size = 18 }: { provider?: string; size?: number }) {
  const key = getModelProvider(provider ?? '')?.logo ?? (provider ?? '').toLowerCase().replace(/\s/g, '')
  const logo = logos[key]
  return logo
    ? <img src={logo} className={['openai', 'moonshot', 'openrouter', 'ollama', 'grok', 'groq'].includes(key) ? 'provider-monochrome' : undefined} width={size} height={size} alt="" aria-hidden="true" draggable={false} style={{ flexShrink: 0, objectFit: 'contain' }} />
    : <AppIcon name="server" size={size} />
}
