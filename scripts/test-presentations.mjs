import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(),'sage-presentations-'))
after(()=>fs.rmSync(root,{recursive:true,force:true}))
const fixture = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2Q==','base64')
const photo = { isEmpty:()=>false,getSize:()=>({width:1400,height:900}),crop:()=>photo,toJPEG:()=>fixture }
let requests = [], replies = []
const load = createTsLoader({
  './tools':{allTools:[]},'./rag':{},'./storage':{isRestorePending:()=>false,getAgentProfile:()=>null},
  './runtime/logger':{writeAppLog:()=>{}},
  './runtime/ToolExecutor':{ executeTool:async (name,args)=>{
    assert.equal(name,'generate_pptx')
    return {status:'completed',result:await generatePptxTool.invoke(args)}
  }},
  electron:{app:{getPath:()=>root,getAppPath:()=>process.cwd()},BrowserWindow:{getAllWindows:()=>[]},nativeImage:{createFromBuffer:()=>photo,createFromDataURL:()=>photo}},
  '../../openaiCompatible':{invokeOpenAICompatibleChat:async options=>{
    requests.push(options)
    const result = replies.shift()
    if (result instanceof Error) throw result
    return result === 'truncated' ? {content:'{',finishReason:'length'} : {content:JSON.stringify(result)}
  }},
})
const { deckIntent,slideCount } = load('src/shared/artifactRequirements.ts')
const { resolveTaskStrategy } = load('src/main/runtime/taskStrategy.ts')
const { produce } = load('src/main/runtime/presentation/engine.ts')
const { preview,render,activeDeck,compose } = load('src/main/runtime/presentation/render.ts')
const { configure, publicSettings, settings } = load('src/main/runtime/presentation/pictures.ts')
const { generatePptxTool } = load('src/main/tools/reportTools.ts')
const { verifyTaskArtifacts } = load('src/main/runtime/artifactValidation.ts')
const { layouts,initialPictures } = load('src/shared/presentation.ts')
const theme = {background:'112233',foreground:'FDFDFD',accent:'F09933',direction:'documentary',font:'Arial'}
const outline = { title:'Water',theme,titles:['Sea','Rain','River','Snow'] }
const slides = outline.titles.map((title,i)=>({title,layout:layouts[i],content:'Water at rest',notes:'Explain '+title,visual:'River scene'}))
test('intent, exact counts and research gates generalize across languages and subjects',()=>{
  for (const [prompt,n] of [['请制作《光，影》的中文PPT，共十二页',12],['请设计一份“红、蓝，绿色”演示文稿，20页',20],['Create a 7-slide PowerPoint',7],['Build a slide deck with 4 slides',4]]) {
    assert.ok(deckIntent(prompt),prompt)
    assert.equal(slideCount(prompt),n,prompt)
  }
  for (const prompt of ['解释PPT','请不要生成PPT','帮我写一份PPT大纲','请总结这份PowerPoint']) assert.equal(deckIntent(prompt),false)
  assert.equal(slideCount('第2页讲解案例'),undefined)
  assert.equal(resolveTaskStrategy('制作科幻故事幻灯片，涉及医疗和金融').evidenceRequired,false)
  assert.equal(resolveTaskStrategy('制作医疗指南研究PPT，需要最新来源').evidenceRequired,true)
})
test('structured planner resumes after failure, bounded retry never delivers partial JSON',async()=>{
  requests=[]
  replies=[outline,'truncated',{slides:slides.slice(0,3)},new Error('disconnected')]
  let deliveries=0,output
  const checkpoint={slides:[]}
  const options={prompt:'制作4页PPT，4:3，每页配图',model:{model:'mock',settings:{}},progress:()=>{},checkpoint,save:async()=>{},
    deliver:async args=>{
      deliveries++
      output=args.filePath
      assert.equal(activeDeck.getStore().slides.length,4)
      return generatePptxTool.invoke(args)
    }}
  await assert.rejects(produce(options),/disconnected/)
  assert.equal(checkpoint.slides.length,3)
  assert.equal(deliveries,0)
  replies=[{slides:slides.slice(3)}]
  const result=await produce(options)
  assert.equal(requests.length,5)
  assert.equal(requests[2].maxTokens,16384)
  assert.equal(deliveries,1)
  assert.equal(result.warnings.length,4)
  const view=await preview(output,3)
  assert.equal(view.ratio,'4:3')
  assert.equal(view.page.notes,'Explain Snow')
  const verification=await verifyTaskArtifacts({outputFiles:[output],result:result.summary,artifactRequirements:{requireFile:true,formats:['pptx']}})
  assert.ok(verification.passed,JSON.stringify(verification))
  await assert.rejects(preview(output,4),/页码/)
})
test('all layouts preserve page count, UTF-8 speakers notes and more than eight pictures',async()=>{
  const deck={title:'春天',theme,ratio:'16:9',slides:Array.from({length:12},(_,i)=>({...slides[0],title:'春天的花园',notes:'春天的故事 '+i,layout:layouts[i%layouts.length],image:'data:image/jpeg;base64,'+fixture.toString('base64')}))}
  const zip=await JSZip.loadAsync(await render(deck))
  assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length,12)
  for (let i=1;i<=12;i++) {
    assert.match(await zip.file('ppt/slides/slide'+i+'.xml').async('string'),/<p:pic>/)
    assert.ok((await zip.file('ppt/notesSlides/notesSlide'+i+'.xml').async('string')).includes('春天的故事 '+(i-1)))
  }
  assert.throws(()=>compose(deck,{...slides[0],content:'文字'.repeat(3000)}),/过长/)
})
test('chat and background tasks go through the same planner and actual PPTX tool',async()=>{
  const agent=load('src/main/agent.ts')
  const runner=load('src/main/taskRunner.ts')
  const prompt='请制作《雨，雪与河流》的4页中文PPT，纯文字'
  const results=[]
  const respond=()=>[outline,{slides:slides.slice(0,3)},{slides:slides.slice(3)}]
  replies=respond()
  const answer=await agent.chatWithAgent([],prompt,()=>{},()=>{},(_,result)=>results.push(result))
  assert.match(answer,/4 页演讲备注/)
  const file=results.find(item=>item.startsWith('PPT 已生成：')).split('：')[1]
  assert.equal((await preview(file,0)).count,4)
  replies=respond()
  const id=runner.createAndRunTask(prompt)
  for(let i=0;runner.hasActiveTasks() && i<200;i++) await new Promise(resolve=>setTimeout(resolve,10))
  await runner.flushTaskWrites()
  const task=runner.getTask(id)
  assert.equal(task.status,'completed',JSON.stringify(task.steps.at(-1)))
  assert.ok(task.verification.passed)
  assert.equal(task.result,answer)
  assert.notEqual(task.outputFiles[0],file)
  assert.equal((await preview(task.outputFiles[0],0)).count,4)
})
test('image keys are protected and cannot be forwarded after endpoint changes',async()=>{
  const value={...initialPictures,mode:'ai',baseUrl:'https://example.com/v1',model:'image',apiKey:'TEST_SECRET'}
  await configure(value,false)
  assert.equal(publicSettings().apiKey,'')
  assert.equal(settings().apiKey,value.apiKey)
  assert.ok(!fs.readFileSync(path.join(root,'ai-agent/presentations/pictures.json'),'utf8').includes('TEST_SECRET'))
  await configure({...value,baseUrl:'https://other.example.com/v1',apiKey:''},false)
  assert.equal(settings().apiKey,'')
  await assert.rejects(configure({...value,baseUrl:'http://example.org'},false),/HTTPS/)
})

test('image provider retries a 503, reuses cached images and respects network restrictions',async t=>{
  let calls=0
  const server=createServer((req,res)=>{
    assert.equal(req.url,'/v1/images/generations')
    if (++calls===1) { res.writeHead(503);res.end();return }
    res.end(JSON.stringify({data:[{b64_json:fixture.toString('base64')}]}))
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const {illustrate}=load('src/main/runtime/presentation/pictures.ts')
  const {withToolPermissions,defaultToolPermissions}=load('src/main/runtime/toolPermissions.ts')
  const cfg={...initialPictures,mode:'ai',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',model:'mock'}
  const build=async()=>{
    const deck={theme,ratio:'16:9',slides:[{...slides[0]}]}
    await illustrate(deck,cfg,new AbortController().signal,()=>{},[],[])
    return deck.slides[0]
  }
  assert.ok((await build()).image)
  assert.ok((await build()).image)
  assert.equal(calls,2)
  const denied=await withToolPermissions({...defaultToolPermissions,allowNetwork:false},build)
  assert.equal(denied.image,undefined)
  assert.match(denied.issue,/禁止联网/)
  assert.equal(calls,2)
})
test('source-aware planning verifies original pages and retains links in notes',async()=>{
  replies=[{queries:['water','rivers']},outline,{slides:slides.slice(0,3)},{slides:slides.slice(3)}]
  const prompt='请研究最近的河流观测报告并生成4页PPT，纯文字'
  const output=await produce({prompt,model:{settings:{},model:'mock'},progress:()=>{},research:resolveTaskStrategy(prompt),
    web:async(name,{url})=>name==='web_search'?'https://example.org/one\nhttps://example.net/two':
      '网页标题: Water\n链接: '+url+'\n正文:\n'+'Observations '.repeat(10),
    deliver:async()=>{
      assert.match(activeDeck.getStore().slides.at(-1).notes,/example.net/)
      return 'PPT 已生成：sample.pptx'
    }})
  assert.equal(output.warnings.length,0)
})

test('streaming continuation deduplicates the boundary and never enables tools',async()=>{
  const calls=[], chunks=[]
  const {streamOpenAICompatibleChat}=createTsLoader({}, {TextDecoder,fetch:async (_,request)=>{
    calls.push(JSON.parse(request.body))
    const first=calls.length===1
    return Response.json({choices:[{message:{content:first?'春天，薄雾':'薄雾渐散'},finish_reason:first?'length':'stop'}]})
  }})('src/main/openaiCompatible.ts')
  const answer=await streamOpenAICompatibleChat({settings:{baseUrl:'https://example.invalid/v1',apiKey:'mock'},model:'mock',
    messages:[{role:'user',content:'write'}],onToken:c=>chunks.push(c)})
  assert.equal(answer,'春天，薄雾渐散')
  assert.equal(chunks.join(''),answer)
  assert.equal(calls.length,2)
  assert.equal(calls[1].tools,undefined)
})
