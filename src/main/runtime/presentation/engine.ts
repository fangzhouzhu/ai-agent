import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import { type Deck } from '../../../shared/presentation'
import { getDefaultArtifactDir } from '../../tools/policy'
import { assertToolAllowed } from '../toolPermissions'
import { atomicWriteJson, readJsonWithBackup } from '../persistence'
import { planDeck, type Checkpoint, type Model, type Progress } from './planner'
import { folder, hash, illustrate, settings, type Web } from './pictures'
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
  const deadline = AbortSignal.timeout(cfg.minutes*60000)
  const signal = input.signal ? AbortSignal.any([deadline,input.signal]) : deadline
  const key = hash(JSON.stringify([input.session || randomUUID(),prompt,model.model,model.settings.baseUrl,input.local?.map(hash)]))
  const path = join(folder(),'drafts',key+'.json')
  const state = input.checkpoint ?? readJsonWithBackup<Checkpoint>(path,{slides:[]})
  if (state.slides.length) progress('从已保存的第 '+state.slides.length+' 页继续')
  const save = input.save ?? (input.session ? ()=>atomicWriteJson(path,JSON.stringify(state)) : async()=>{})
  let context = input.context
  if (input.research?.evidenceRequired && input.web) {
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
  const noImages = /(?:不要|不需要|无需|不用|禁止|不加)(?:任何|使用|生成)?(?:配图|插图|图片)|纯文字|no images/i.test(prompt)
  if (!noImages) {
    const urls = prompt.match(/https?:\/\/[^\s)]+?\.(?:jpe?g|png|webp)(?:\?[^\s)]*)?/gi) || []
    if (/不要联网|禁止联网|不联网|离线/.test(prompt)) cfg.mode = 'local'
    if (/禁止生成|仅用附件|只用附件|仅使用本地/.test(prompt)) cfg.mode = 'local'
    if (/仅用网络|只用网络/i.test(prompt) && cfg.mode !== 'local') cfg.mode = 'web'
    if (/不要\s*AI|不用\s*AI|不使用\s*AI|no ai/i.test(prompt)) {
      if (cfg.mode==='mixed') cfg.mode='web'
      if (cfg.mode==='ai') cfg.mode='off'
    }
    const requested = /配图|图片|插图|大图|illustration|images/i.test(prompt)
    if (cfg.mode !== 'off' || requested) for (const p of deck.slides) p.visual ||= p.title
    if (requested || cfg.mode!=='off' || urls.length || input.local?.length) {
      await illustrate(deck,cfg,signal,progress,input.local || [],cfg.mode==='local'?[]:urls,input.web)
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
  const summary = `${deck.slides.length} 页 · ${deck.ratio} · ${photos} 张配图 · ${deck.slides.length} 页演讲备注`
  return { warnings, summary: `《${deck.title}》\n\n${summary}` + (warnings.length ? '\n\n部分完成，'+Array.from(new Set(warnings.map(w=>w.replace(/^第 \d+ 页 /,'')))).join('、')+'。可在预览中查看详情。' : '') }
}
