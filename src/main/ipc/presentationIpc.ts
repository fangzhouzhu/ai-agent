import { dialog, ipcMain } from 'electron'
import { z } from 'zod'
import { getAgentModel, getAgentProvider, getOnlineSettings } from '../agent'
import { connection } from '../runtime/modelGateway'
import { executeTool } from '../runtime/ToolExecutor'
import { configure, publicSettings, illustrate, settings } from '../runtime/presentation/pictures'
import { activeDeck, preview, readDeck } from '../runtime/presentation/render'
import { argsFor } from '../runtime/presentation/engine'
import { revisePage } from '../runtime/presentation/planner'
import { artifactPathFromToolResult } from '../runtime/artifactValidation'

export function registerPresentationIpc() {
  ipcMain.handle('deck:config',()=>publicSettings())
  ipcMain.handle('deck:save',(_,input,test)=>configure(input,!!test))
  ipcMain.handle('deck:preview',(_,path,index)=>preview(path,index))
  ipcMain.handle('deck:revise',async (_,path,index,instruction,photo)=>{
    const deck = await readDeck(path)
    if (!Number.isInteger(index) || !deck.slides[index]) throw new Error('页码无效')
    const stop = AbortSignal.timeout(600000)
    const before = deck.slides[index]
    const request = z.string().trim().min(1).max(3000).parse(instruction)
    const model = { model:getAgentModel(),settings:connection(getAgentProvider(),getOnlineSettings()) }
    const next: import("../../shared/presentation").Page = await revisePage(model,stop,deck,index,request)
    deck.slides[index] = { ...before,...next }
    if (photo) {
      const cfg = settings()
      if (!['auto','ai','mixed'].includes(cfg.mode)) throw new Error('请先在模型与连接中启用 AI 配图。')
      deck.slides[index] = next
      next.visual ||= next.title
      await illustrate(deck,cfg,stop,()=>{},[],[],undefined,index,model)
      if (!next.image) throw new Error(next.issue || '配图失败')
    }
    const args = argsFor(deck)
    const receipt = await activeDeck.run(deck,()=>executeTool('generate_pptx',args,{
      signal:stop, timeoutMs:300000,
      confirm:async ()=> (await dialog.showMessageBox({ type:'question',message:'保存修改后的演示文稿副本？',detail:args.filePath,buttons:['保存副本','取消'],cancelId:1 })).response===0,
    }))
    const result = artifactPathFromToolResult('generate_pptx',receipt.result)
    if (!result) throw new Error(receipt.result)
    return result
  })
}
