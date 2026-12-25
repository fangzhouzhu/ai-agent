import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import { type Deck } from '../../../shared/presentation'
import { getDefaultArtifactDir } from '../../tools/policy'
import { assertToolAllowed } from '../toolPermissions'
import { atomicWriteJson, readJsonWithBackup } from '../persistence'
import { planDeck, type Checkpoint, type Model, type Progress } from './planner'
import { folder, hash, illustrate, settings, type Web } from './pictures'
import { illustrationSource } from './illustration'
import { researchDeck } from './research'
import { activeDeck, compose, issues } from './render'

export function argsFor(deck:Deck) {
  const name = deck.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().slice(0,48) || '演示文稿'
  return { filePath: join(getDefaultArtifactDir(),name+'-'+randomUUID().slice(0,8)+'.pptx'),
    title:deck.title, slides:deck.slides.map(({title,content,notes,visual,layout})=>({title,content,notes,visual,layout})) }
}
export async function produce(input:{
  prompt:string; model:Model; signal?:AbortSignal; progress:Progress; web?:Web; local?:string[]; context?:string
  research?:import('../taskStrategy').TaskStrategy
  checkpoint?:Checkpoint; save?:()=>Promise<void>; session?:string
  deliver:(args:ReturnType<typeof argsFor>,signal:AbortSignal)=>Promise<string>
}) {
  assertToolAllowed('generate_pptx')
  const { prompt, model, progress } = input
  const cfg = { ...settings() }
  const offline = /(?:不要|禁止|不允许|无需|不使用|不用|不)(?:联网|上网|网络搜索|搜索网络)|离线|offline|no web/i.test(prompt)
  const deadline = AbortSignal.timeout(cfg.minutes*60000)
  const signal = input.signal ? AbortSignal.any([deadline,input.signal]) : deadline
  const key = hash(JSON.stringify([input.session || randomUUID(),prompt,model.model,model.settings.baseUrl,input.local?.map(hash)]))
  const path = join(folder(),'drafts',key+'.json')
  const state = input.checkpoint ?? readJsonWithBackup<Checkpoint>(path,{slides:[]})
  if (state.slides.length) progress('从已保存的第 '+state.slides.length+' 页继续')
  const save = input.save ?? (input.session ? ()=>atomicWriteJson(path,JSON.stringify(state)) : async()=>{})
  let context = input.context
  if (!offline && input.research?.evidenceRequired && input.web) {
    if (!state.sources) {
      state.sources = await researchDeck(prompt,input.research,model,signal,input.web,progress)
      await save()
    }
    context = (context || '') + '\n' + state.sources
  }
  const deck = await planDeck(prompt,model,signal,state,save,progress,context)
  const sources = state.sources || (input.checkpoint && context)
  if (sources) {
    const links = [...new Set(sources.match(/https?:\/\/[^\s<>"\u3000-\u9fff\uff00-\uffef]+/g))].map(s=>s.replace(/[)\];]+$/,''))
    if (links.length) deck.slides.at(-1)!.notes += '\n\n参考来源\n'+links.join('\n')
  }
  const noImages = /(?:不要|不需要|无需|不用|禁止|不加)(?:任何|使用|生成)?(?:配图|插图|图片|插画|照片)|纯文字|no images/i.test(prompt)
  const requested = !noImages && /配图|图片|插图|插画|大图|照片|illustration|images|photos/i.test(prompt)
  const webOnly = /(?:仅|只)(?:可|能|允许)?(?:使用|用|采用)?(?:网络|网上|真实|实拍)|仅限网络|真实照片|实拍照片|新闻照片|web images only|real photos only/i.test(prompt)
  const noAi = /(?:不要|不用|禁止|不使用|不允许|不得|无需|不需要)\s*(?:使用|用)?\s*(?:AI|生成)|no ai|do not generate images/i.test(prompt)
  if (!noImages) {
    const urls = prompt.match(/https?:\/\/[^\s)]+?\.(?:jpe?g|png|webp)(?:\?[^\s)]*)?/gi) || []
    if (offline || /不(?:要|用|使用)网络(?:图|配图)/.test(prompt)) cfg.mode = 'local'
    if (/(?:仅|只)(?:限|能|允许)?(?:使用|用)?(?:附件|本地|指定素材)/.test(prompt)) cfg.mode = 'local'
    // Keep an explicit web-only configuration and never substitute an illustration for evidence.
    if (cfg.mode === 'auto' && (!requested || input.research?.evidenceRequired || sources)) cfg.mode = 'web'
    if (webOnly && cfg.mode !== 'local' && cfg.mode !== 'off') cfg.mode = 'web'
    if (noAi) {
      if (cfg.mode==='mixed' || cfg.mode==='auto') cfg.mode='web'
      if (cfg.mode==='ai') cfg.mode='off'
    }
    if (cfg.mode !== 'off' || requested) for (const p of deck.slides) p.visual ||= p.title
    if (requested || cfg.mode!=='off' || urls.length || input.local?.length) {
      await illustrate(deck,cfg,signal,progress,input.local || [],cfg.mode==='local'?[]:urls,input.web,undefined,model)
    }
  }
  signal.throwIfAborted()
  progress('检查排版、图片和备注')
  deck.slides.forEach(p=>compose(deck,p))
  progress('写入文件并验证放映效果')
  const result = await activeDeck.run(deck,()=>input.deliver(argsFor(deck),input.signal ?? new AbortController().signal))
  if (!result.startsWith('PPT 已生成：')) throw new Error(result)
  if (!input.checkpoint) await Promise.all([path,path+'.bak'].map(file=>fs.rm(file,{force:true}).catch(()=>{})))
  const warnings = issues(deck)
  const photos = deck.slides.filter(p=>p.image).length
  const generated = deck.slides.filter(p=>p.image && p.source===illustrationSource).length
  const origin = generated ? `（其中 ${generated} 张为 AI 生成的矢量插画）` : ''
  const summary = `${deck.slides.length} 页 · ${deck.ratio} · ${photos} 张配图${origin} · ${deck.slides.length} 页演讲备注`
  const fallback = deck.slides.length-photos
  const layout = fallback ? ` · ${fallback} 页图形排版` : ''
  // A graphical layout is a complete result unless pictures were explicitly requested.
  const unmet = requested ? warnings : warnings.filter(w=>!w.endsWith('：未找到匹配素材'))
  const retry = cfg.mode === 'web' && !webOnly && !noAi
    && unmet.some(w=>w.endsWith('：未找到匹配素材'))
    ? '\n\n缺图页已使用图形排版。可提供图片链接，或配置“先搜索，缺图时使用 AI”后重新执行（生成图片可能收费）。' : ''
  return { warnings:unmet, summary: `《${deck.title}》\n\n${summary}${layout}` +
    (warnings.length ? '\n\n配图说明：'+warnings.join('；')+'。' : '') + retry }
}
