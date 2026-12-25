import { nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { type Deck } from '../../../shared/presentation'
import { dataRoot } from '../dataLocation'
import { downloadImage } from '../reportImages'
import { getToolPermissions } from '../toolPermissions'
import { drawScene, illustrationSource } from './illustration'
import type { Model, Progress } from './planner'

export const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
export const folder = () => join(dataRoot(), 'presentations')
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
export async function illustrate(deck: Deck, signal: AbortSignal, progress: Progress,
  local: string[], urls: string[], web?: Web, only?: number, model?: Model, limit?: 'local' | 'web') {
  const queue = deck.slides.map((_,i)=>i).filter(i=>(only === undefined || i===only) &&
    ((deck.slides[i].picture !== 'none' && deck.slides[i].visual) || local[i] || urls[i]))
  const network = getToolPermissions().allowNetwork
  const used = new Set<string>()
  let imageBytes = 0
  let done = 0
  const total = queue.length
  await Promise.all(Array.from({ length: Math.min(total,2) }, async () => {
    while (queue.length) {
      signal.throwIfAborted()
      const i = queue.shift()!
      const slide = deck.slides[i]
      const mode = limit ?? slide.picture ?? 'auto'
      let data: Buffer | undefined
      try {
        if (local[i]) data = normalize(Buffer.from(local[i].split(',')[1], 'base64'))
        else if (!network && (urls[i] || mode !== 'local')) throw new Error('当前智能体禁止联网')
        else if (urls[i]) {
          slide.source = urls[i]
          data = normalize(Buffer.from((await downloadImage(urls[i],urls[i],AbortSignal.any([signal,AbortSignal.timeout(15000)]))).dataUrl.split(',')[1],'base64'))
        } else if (mode === 'web' || mode === 'auto') {
          try {
            const found = web && await findImage(slide.search || slide.title, web, used, signal)
            if (found) {
              data = found.data
              slide.source = found.source
            }
          } catch (e) {
            signal.throwIfAborted()
            if (mode==='web' || String(e).includes('取消工具调用')) throw e
          }
        }
        if (!data && (mode === 'auto' || mode === 'draw') && model) {
          progress(`第 ${i+1} 页正在按分镜生成插画`)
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
            slide.issue = '自动生成插画失败'
          }
        }
        if (data && imageBytes + data.length > 44*1024*1024) {
          slide.issue = '图片总量达到文件预算'
        } else if (data) {
          imageBytes += data.length
          slide.image = 'data:image/jpeg;base64,'+data.toString('base64')
          if (nativeImage.createFromBuffer(data).getSize().width<800) slide.issue = '图片宽度不足 800 像素'
        } else slide.issue ??= '未找到匹配素材'
      } catch (e) {
        signal.throwIfAborted()
        if (String(e).includes('取消工具调用')) throw e
        slide.issue = String(e).match(/当前智能体禁止联网/)?.[0] || '配图失败'
      }
      progress(`配图处理 ${++done}/${total}`)
    }
  }))
}
