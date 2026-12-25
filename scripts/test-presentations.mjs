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
  await configure({...initialPictures,mode:'web'},false)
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
  assert.deepEqual([...result.warnings],['全部 4 页：未找到匹配素材'])
  assert.match(result.summary,/先搜索，缺图时使用 AI/)
  const view=await preview(output,3)
  assert.equal(view.ratio,'4:3')
  assert.equal(view.page.notes,'Explain Snow')
  const verification=await verifyTaskArtifacts({outputFiles:[output],result:result.summary,artifactRequirements:{requireFile:true,formats:['pptx']}})
  assert.ok(verification.passed,JSON.stringify(verification))
  await assert.rejects(preview(output,4),/页码/)
  await configure(initialPictures,false)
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
test('automatic search runs without image instructions and respects opt-outs',async()=>{
  for (const suffix of ['', '，离线制作', '，仅使用附件', '，不要图片']) {
    let searches=0
    const output=await produce({prompt:'制作4页PPT'+suffix,checkpoint:{outline,slides},model:{model:'mock',settings:{}},
      progress:()=>{},web:async()=>{ searches++; return '' },
      deliver:async()=> 'PPT 已生成：sample.pptx'})
    assert.equal(searches,suffix?0:4)
    assert.equal(output.warnings.length,0)
    assert.match(output.summary,/4 页图形排版/)
  }
})

test('automatic illustrations fill only the ten missing pages and pass PPTX image checks',async()=>{
  const pages=Array.from({length:12},(_,i)=>({...slides[i%4],title:'场景'+i,visual:'未来城市'+i}))
  const checkpoint={outline:{...outline,titles:pages.map(p=>p.title)},slides:pages}
  requests=[]
  replies=pages.slice(2).map((_,i)=>({sky:'081020',horizon:'00aaff',layers:Array.from({length:8},(_,j)=>({
    d:`M${j*60} 540 v-${180+i*15+j*10} h42 V540 Z`,fill:'F0F0F0'
  }))}))
  let zip
  const result=await produce({prompt:'制作12页中文PPT，每页高清配图',checkpoint,model:{model:'mock',settings:{}},
    local:Array(2).fill('data:image/jpeg;base64,'+fixture.toString('base64')),web:async()=>'',progress:()=>{},
    deliver:async()=>{
      const deck=activeDeck.getStore()
      assert.equal(deck.slides.filter(p=>p.source?.includes('矢量插画')).length,10)
      zip=await JSZip.loadAsync(await render(deck))
      return 'PPT 已生成：sample.pptx'
    }})
  assert.equal(requests.length,10)
  assert.equal(result.warnings.length,0)
  assert.match(result.summary,/12 张配图（其中 10 张为 AI 生成的矢量插画）/)
  for(let i=1;i<=12;i++) assert.match(await zip.file('ppt/slides/slide'+i+'.xml').async('string'),/<p:pic>/)
})
test('4:3 half-page drawings clear the width check and blank scenes are rejected',async()=>{
  const {drawScene}=load('src/main/runtime/presentation/illustration.ts')
  const draw=()=>drawScene({theme,ratio:'4:3'}, {...slides[0],layout:'left'}, {model:'mock',settings:{}},new AbortController().signal,()=>{})
  const drawing={sky:'123456',horizon:'654321',layers:Array.from({length:6},(_,i)=>({
    d:`M${20+i*48} 180 h25 v180 h-25 Z`,fill:'eeeeff'
  }))}
  replies=[drawing,{...drawing,layers:Array(6).fill({d:'M2000 0 h20 v40 Z',fill:'eeeeff'})}]
  const png=await draw()
  assert.ok(png.readUInt32BE(16)>=800)
  await assert.rejects(draw(),/缺少可见主体/)
})

test('explicit source limits, failed drawing and cancellation cannot produce false successes',async()=>{
  const options={checkpoint:{outline:{...outline,titles:['Sea']},slides:[slides[0]]},model:{model:'mock',settings:{}},
    web:async()=>'',progress:()=>{},deliver:async()=> 'PPT 已生成：sample.pptx'}
  requests=[]
  for(const suffix of ['只用网络图片','禁止使用 AI','仅使用附件','离线','需要真实照片']){
    const result=await produce({...options,prompt:'制作1页PPT，每页配图，'+suffix})
    assert.equal(result.warnings.length,1)
  }
  assert.equal(requests.length,0)
  const invalid={sky:'000000',horizon:'ffffff',layers:Array(6).fill({d:'M0 0"/><image href="file:///x"/>',fill:'aaaaaa'})}
  replies=[invalid,invalid]
  const failed=await produce({...options,prompt:'制作1页PPT，每页配图'})
  assert.match(failed.warnings[0],/自动生成插画失败/)
  assert.equal(requests.length,2)
  await assert.rejects(produce({...options,prompt:'制作1页PPT，每页配图',web:async()=>{throw Error('取消工具调用')}}),/取消工具调用/)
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

test('default web illustrations filter unrelated, small, broken and duplicate pictures',async()=>{
  assert.equal(initialPictures.mode,'auto')
  const downloads=[]
  const isolated=createTsLoader({
    electron:{app:{getPath:()=>root},nativeImage:{createFromBuffer:()=>photo}},
    '../reportImages':{downloadImage:async url=>{
      downloads.push(url)
      if(url.endsWith('broken')) throw Error('404')
      return {width:url.endsWith('small')?200:1200,height:700,dataUrl:'data:image/jpeg;base64,'+fixture.toString('base64')}
    }},
  })
  const {illustrate}=isolated('src/main/runtime/presentation/pictures.ts')
  const deck={theme,ratio:'16:9',slides:slides.slice(0,2).map(s=>({...s,search:'垂直森林'}))}
  const web=async(name,args)=>{
    if(name==='web_search') {
      assert.equal(args.query,'垂直森林 图片')
      return 'https://example.org/a https://example.org/b'
    }
    if(args.url.endsWith('/a'))throw Error('bad page')
    return '图片候选: '+JSON.stringify(['logo','other','small','broken','great'].map(key=>({
      alt:key==='other'?'火车':key==='logo'?'森林 logo':'垂直森林建筑',sourceUrl:args.url,url:'https://example.org/'+key
    })))
  }
  await illustrate(deck,{...initialPictures,concurrency:1},new AbortController().signal,()=>{},[],[],web)
  assert.deepEqual(downloads.map(url=>url.split('/').pop()),['small','broken','great'])
  assert.equal(deck.slides[0].source,'https://example.org/b')
  assert.ok(deck.slides[0].image)
  assert.equal(deck.slides[1].issue,'未找到匹配素材')
  const queries=[]
  const pages=[]
  const scene={...slides[0],search:'未来城市 少年背影 摩天大楼屋顶 飞行汽车 悬浮建筑 霓虹夜景 科幻电影 写实3D渲染'}
  await illustrate({theme,slides:[scene]},initialPictures,new AbortController().signal,()=>{},[],[],async(name,args)=>{
    if(name==='web_search'){
      queries.push(args.query)
      return queries.length===1?'https://example.org/a':'https://example.org/a https://example.org/b https://gallery.example.org/city'
    }
    pages.push(args.url)
    return '图片候选: '+JSON.stringify([{alt:pages.length===1?'科幻电影':'未来城市',url:args.url+'.jpg',sourceUrl:args.url}])
  })
  assert.deepEqual(queries,['未来城市 少年背影 图片','未来城市 图片'])
  assert.deepEqual(pages,['https://example.org/a','https://gallery.example.org/city'])
  assert.ok(scene.image)
  assert.equal(scene.issue,undefined)
  let calls=0
  const privateDeck={theme,slides:['Contact me@example.com','Visit https://example.org','Account 123456789'].map(title=>({...slides[0],title}))}
  await illustrate(privateDeck,initialPictures,new AbortController().signal,()=>{},[],[],async()=>{calls++;return ''})
  assert.equal(calls,0)
})

test('without photos the same layout boxes produce editable diagrams on both slide sizes',async()=>{
  for (const ratio of ['16:9','4:3']) {
    const deck={title:'未来',theme,ratio,slides:layouts.map(layout=>({...slides[0],layout,
      title:'未来教育',content:'走进历史课堂\n已实现｜虚拟课堂\n2050年设想｜重建历史场景'}))}
    const zip=await JSZip.loadAsync(await render(deck))
    for(const [i,page] of deck.slides.entries()){
      const boxes=compose(deck,page)
      assert.ok(boxes.filter(b=>!b.text).length>=3,page.layout)
      assert.ok(boxes.every(b=>!b.photo))
      const xml=await zip.file('ppt/slides/slide'+(i+1)+'.xml').async('string')
      assert.match(xml.replace(/<[^>]*>/g,''),/重建历史场景/)
      assert.doesNotMatch(xml,/<p:pic>/)
    }
  }
})
