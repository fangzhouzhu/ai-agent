import { nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import { z } from 'zod'
import { initialPictures, type Deck, type PictureSettings } from '../../../shared/presentation'
import { dataRoot } from '../dataLocation'
import { protectSettings, unlockSettings } from '../credentials'
import { atomicWriteJson, readActiveConfig } from '../persistence'
import { downloadImage } from '../reportImages'
import { getToolPermissions } from '../toolPermissions'
import { drawScene, illustrationSource } from './illustration'
import type { Model, Progress } from './planner'

export const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
export const folder = () => join(dataRoot(), 'presentations')
const configFile = () => join(folder(), 'pictures.json')
export function settings(): PictureSettings {
  return unlockSettings(readActiveConfig(configFile(), initialPictures))
}
export function publicSettings() {
  const cfg = settings()
  return { ...cfg, apiKey: '', saved: !!cfg.apiKey }
}
export async function configure(input: PictureSettings, test: boolean) {
  const cfg = z.object({
    mode: z.enum(['auto','off','ai','web','local','mixed']), baseUrl: z.string().trim().max(500), model: z.string().trim().max(150),
    apiKey: z.string().trim().max(4096), quality: z.enum(['auto','low','medium','high']), concurrency: z.number().int().min(1).max(4),
    minutes: z.number().int().min(5).max(120),
  }).parse(input)
  cfg.baseUrl = cfg.baseUrl.replace(/\/+$/, '')
  if (cfg.mode === "off") cfg.apiKey = ""
  const old = settings()
  if (!cfg.apiKey && cfg.baseUrl === old.baseUrl && cfg.mode !== 'off') cfg.apiKey = old.apiKey
  if (test || cfg.mode === 'ai' || cfg.mode === 'mixed') {
    if (!cfg.model || !cfg.baseUrl) throw new Error('请填写图片模型和 API 根地址。')
    const url = new URL(cfg.baseUrl)
    if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw new Error('请使用 HTTPS 或本机 API 地址，不含密钥和查询参数。')
  }
  if (test) {
    const response = await fetch(cfg.baseUrl+'/models', { headers: headers(cfg), redirect:'error', signal:AbortSignal.timeout(15000) })
    await response.body?.cancel()
    if (!response.ok) throw new Error('模型列表连接失败，HTTP '+response.status)
  } else {
    await atomicWriteJson(configFile(), JSON.stringify(protectSettings(cfg)))
    if (!cfg.apiKey) await fs.rm(configFile()+'.bak',{force:true})
  }
}
function headers(cfg: PictureSettings) {
  return { 'Content-Type':'application/json', ...(cfg.apiKey ? { Authorization:'Bearer '+cfg.apiKey } : {}) }
}
async function generate(cfg: PictureSettings, prompt: string, signal: AbortSignal) {
  const key = hash(JSON.stringify([cfg.baseUrl,cfg.model,cfg.quality,prompt]))
  const cache = join(folder(), 'pictures', key+'.jpg')
  const existing = await fs.readFile(cache).catch(()=>null)
  if (existing && !nativeImage.createFromBuffer(existing).isEmpty()) return existing
  const response = await fetch(cfg.baseUrl+'/images/generations', {
    method:'POST', headers: headers(cfg), redirect:'error', signal,
    body: JSON.stringify({ model:cfg.model, prompt, size:'1536x1024', quality:cfg.quality, n:1 }),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('图片服务 HTTP '+response.status)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let bytes = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > 24*1024*1024) throw new Error('图片响应过大')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel().catch(()=>{}) }
  const item = JSON.parse(Buffer.concat(chunks).toString()).data?.[0]
  const data = item?.b64_json || (item?.url && (await downloadImage(item.url, cfg.baseUrl, signal)).dataUrl.split(',')[1])
  if (!data) throw new Error('图片服务未返回可用图片')
  const jpeg = normalize(Buffer.from(data,'base64'))
  await fs.mkdir(join(folder(),'pictures'), {recursive:true})
  signal.throwIfAborted()
  await fs.writeFile(cache, jpeg)
  return jpeg
}
function normalize(bytes: Buffer) {
  const photo = nativeImage.createFromBuffer(bytes)
  const { width, height } = photo.getSize()
  if (photo.isEmpty() || width*height > 24000000 || Math.min(width,height)<80) throw new Error('图片无效或尺寸不合适')
  return (width>1920 ? photo.resize({width:1920}) : photo).toJPEG(88)
}
export type Web = (name: string, args: Record<string, unknown>) => Promise<string>
async function* imagePages(queries: Set<string>, web: Web, signal: AbortSignal) {
  const visited = new Set<string>()
  const hosts = new Set<string>()
  for (const query of queries) {
    signal.throwIfAborted()
    const results = await web('web_search',{ query: query + ' 图片' })
    if (results.startsWith('联网搜索失败')) continue
    // A gallery may return the same verification page for every result.
    const fresh: string[] = [], repeated: string[] = []
    for (const url of new Set(results.match(/https?:\/\/[^\s)<>"]+/g))) {
      if (visited.has(url)) continue
      let host: string
      try { host = new URL(url).hostname } catch { continue }
      if (hosts.has(host)) repeated.push(url)
      else { hosts.add(host); fresh.push(url) }
    }
    for (const url of [...fresh,...repeated].slice(0,queries.size === 1 ? 5 : 3)) {
      visited.add(url)
      yield url
      if (visited.size >= 5) return
    }
  }
}
async function findImage(subject: string, web: Web, used: Set<string>, signal: AbortSignal) {
  if (/@|(?:https?:\/\/|www\.)|[a-z]:[\\/]|(?:\d[\s-]*){7,}/i.test(subject)) return
  // Prefer the subject over scene and styling instructions. Broaden only after a miss.
  const words = subject.trim().split(/[\s,，、;；]+/).filter(Boolean)
  const limit = /[\u4e00-\u9fff]/.test(subject) ? 2 : 5
  const primary = words.slice(0,limit).join(' ')
  const queries = new Set([primary, words.slice(0,Math.floor(limit/2)).join(' ')])
  const keywords = primary.toLowerCase().match(/[a-z]{3,}|[\u4e00-\u9fa5]{2,}/g) || []
  const terms = keywords.flatMap(word => /^[a-z]/.test(word) ? [word] :
    Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2)))
    .filter(word=>!['未来','图片','配图','高清','世界','the','and','for'].includes(word))
  if (!terms.length) return
  let attempts = 0
  for await (const url of imagePages(queries,web,signal)) {
    signal.throwIfAborted()
    try {
      const text = await web('fetch_url',{ url, publicOnly:true, maxLength:1000 })
      const candidates: import('../reportImages').ReportImageCandidate[] =
        JSON.parse(text.match(/^图片候选[:：]\s*(.+)$/m)?.[1] || '[]')
      const ranked = candidates.filter(item=>item.sourceUrl && item.url && item.alt &&
        !/需核对|logo|标志|二维码|头像|广告|水印/i.test(item.alt))
        .map(item=>({item,score:terms.filter(term=>item.alt.toLowerCase().includes(term)).length}))
        .filter(entry=>entry.score>0).sort((a,b)=>b.score-a.score)
      for (const {item} of ranked) {
        if (used.has(item.url)) continue
        if (++attempts>4) return
        used.add(item.url)
        try {
          const photo = await downloadImage(item.url,item.sourceUrl,AbortSignal.any([signal,AbortSignal.timeout(7000)]))
          if (photo.width<800 || photo.height<400 || photo.width/photo.height>3) continue
          const data = normalize(Buffer.from(photo.dataUrl.split(',')[1],'base64'))
          const key = hash(data)
          if (used.has(key)) continue
          used.add(key)
          return { data, source:item.sourceUrl }
        } catch { signal.throwIfAborted() }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (String(error).includes('取消工具调用')) throw error
    }
  }
}
export async function illustrate(deck: Deck, cfg: PictureSettings, signal: AbortSignal, progress: Progress,
  local: string[], urls: string[], web?: Web, only?: number, model?: Model) {
  const queue = deck.slides.map((_,i)=>i).filter(i=>(only === undefined || i===only) &&
    (deck.slides[i].visual || local[i] || urls[i]))
  const network = getToolPermissions().allowNetwork
  const used = new Set<string>()
  let imageBytes = 0
  let done = 0
  const total = queue.length
  await Promise.all(Array.from({ length: Math.min(total,cfg.concurrency) }, async () => {
    while (queue.length) {
      signal.throwIfAborted()
      const i = queue.shift()!
      const slide = deck.slides[i]
      let data: Buffer | undefined
      try {
        if (local[i]) data = normalize(Buffer.from(local[i].split(',')[1], 'base64'))
        else if (!network && (urls[i] || !['off','local'].includes(cfg.mode))) throw new Error('当前智能体禁止联网')
        else if (urls[i]) {
          slide.source = urls[i]
          data = normalize(Buffer.from((await downloadImage(urls[i],urls[i],AbortSignal.any([signal,AbortSignal.timeout(15000)]))).dataUrl.split(',')[1],'base64'))
        } else if (['web','mixed','auto'].includes(cfg.mode)) {
          try {
            const found = web && await findImage(slide.search || slide.title, web, used, signal)
            if (found) {
              data = found.data
              slide.source = found.source
            }
          } catch (e) {
            signal.throwIfAborted()
            if (cfg.mode==='web' || String(e).includes('取消工具调用')) throw e
          }
        }
        if (!data && cfg.mode === 'auto' && model) {
          progress(`第 ${i+1} 页缺少素材，正在按分镜生成插画`)
          try {
            const png = await drawScene(deck, slide, model, signal, progress)
            const key = hash(png)
            if (used.has(key)) throw new Error('插画重复')
            used.add(key)
            data = normalize(png)
            slide.source = illustrationSource
          } catch (error) {
            signal.throwIfAborted()
            if (String(error).includes('取消工具调用')) throw error
            slide.issue = '未找到匹配素材，自动生成插画失败'
          }
        }
        if (!data && ['ai','mixed'].includes(cfg.mode)) {
          const prompt = deck.theme.direction + '\n' + slide.visual + '\n' + deck.ratio + ' editorial photography or illustration, no lettering, no watermark.'
          try { data = await generate(cfg,prompt,AbortSignal.any([signal,AbortSignal.timeout(300000)])) }
          catch (error) {
            if (!/HTTP (429|503)/.test(String(error))) throw error
            signal.throwIfAborted()
            data = await generate(cfg,prompt,AbortSignal.any([signal,AbortSignal.timeout(300000)]))
          }
        }
        if (data && imageBytes + data.length > 44*1024*1024) {
          slide.issue = '图片总量达到文件预算'
        } else if (data) {
          imageBytes += data.length
          slide.image = 'data:image/jpeg;base64,'+data.toString('base64')
          if (nativeImage.createFromBuffer(data).getSize().width<800) slide.issue = '图片宽度不足 800 像素'
        } else slide.issue ??= cfg.mode === 'off' ? '未开启配图服务' : '未找到匹配素材'
      } catch (e) {
        signal.throwIfAborted()
        if (String(e).includes('取消工具调用')) throw e
        slide.issue = String(e).match(/图片服务 HTTP \d+|当前智能体禁止联网/)?.[0] || '配图失败'
      }
      progress(`配图处理 ${++done}/${total}`)
    }
  }))
}
