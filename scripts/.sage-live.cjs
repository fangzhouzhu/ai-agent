const {app}=require('electron'),fs=require('fs'),path=require('path'),os=require('os')
app.setPath('userData',path.join(app.getPath('appData'),'centibot'))
app.whenReady().then(async()=>{
 const {createTsLoader}=await import('./lib/load-typescript.mjs')
 const overrides={}
 const load=createTsLoader(overrides,{TextDecoder,TextEncoder,Response,Request,Headers,ReadableStream,URLSearchParams,FormData,Blob})
 const root='F:\\learn\\测试工程能力'
 const before={has:name=>name!=='forest-play.html'}
 const {getModelSettings}=load('src/main/storage.ts')
 const settings=getModelSettings().onlineProfiles.find(p=>new URL(p.baseUrl).origin==='https://api.deepseek.com')
 if(!settings?.apiKey)throw Error('No configured DeepSeek profile')
 const {withProjectRoot,currentProjectChanges}=load('src/main/runtime/projectContext.ts')
 const runner=load('src/main/runtime/projectCommandRunner.ts')
 overrides['./runtime/projectCommandRunner']={...runner,runProjectCommand:(command,opt)=>{
 const n=opt.native
 if(n&&n.action==='replace_text'&&before.has(path.relative(root,path.resolve(root,n.target)).toLowerCase()))throw Error('原文件不可修改')
 if(!n&&!/^(?:node --check [a-zA-Z0-9_.-]+\.js|git status -sb|node --version)$/.test(command))throw Error('本次测试不执行自定义写入。请使用 create_file 和 stdin 创建新文件，使用 read_text 核对。')
 return runner.runProjectCommand(command,opt)
 }}
 const {chatWithProjectAgent}=load('src/main/projectAgent.ts')
 const started=Date.now(),model='deepseek-flash',toolCalls=[],toolResults=[]
 const message=process.env.SAGE_CASE||'只修改刚才生成的 forest-play.html。已实际看到镜头被近处树冠完全遮挡，猫狗太小。第54行是相机，第85行是滚轮，第231行是最近树木半径，第500行是动物轨迹。先用 read_text 配合 startLine、lineCount 分段查看这些内容，不要用 rg 或 Shell。将最近树木半径调到14以上，镜头最大半径限制为12，初始目标高度0.8。，使用 replace_text 精确替换，保留原注释。调整初始相机到 radius 10 左右，phi 1.18，树冠沿水平方向不要遮挡轨道，限制最远缩放，环绕时也要看清动物。减小左上遮罩，只保留小标题。把动物的角速度统一在0.45左右避免猫狗重叠，保持 3 猫 3 狗和交互。无需运行自定义终端命令，自动静态检查后简短汇报。'||'在这个项目下创建一个HTML，然后使用three.JS生成几个小猫小狗在树林玩耍的页面。保留原有文件，使用新文件 forest-play.html，可以用在线 Three.js。请实际完成并验证。使用 create_file 和 stdin，完整实现动态场景，动物有清晰的脸、耳朵、四肢和尾巴，树林有层次、阳光和阴影。不要使用 npm。检查时使用 read_text。'
 const log=(...args)=>console.log(Date.now()-started,...args)
 await withProjectRoot(root,async()=>{
 let content='',isError=false
 try{content=await chatWithProjectAgent({history:[],message,systemPrompt:'你是 Sage，使用中文回答。',provider:'openai-compatible',model,settings,attachments:[],signal:AbortSignal.timeout(155000),
 onToken(){},onToolCall(toolName,input){
 if(toolName==='project_model_progress'){toolCalls.at(-1).input=input;return}
 log(toolName,String(input.command||input.phase||input.operation).slice(0,120),input.target)
 toolCalls.push({toolName,input})},
 onToolResult(toolName,result){const r=JSON.parse(result);log(r.status,r.durationMs,(r.error||r.output||'').slice(0,160));toolResults.push({toolName,result})}
 })}catch(e){isError=true;content=String(e.message).replaceAll(settings.apiKey,'[redacted]')}
 const durationMs=Date.now()-started;log('final',content.slice(0,350))
 const record={message,assistant:{id:'real',role:'assistant',content,toolCalls,toolResults,isError,durationMs,modelInfo:{model,scene:'DeepSeek'},fileChanges:[...currentProjectChanges().values()]}}
 fs.writeFileSync(path.join(process.env.LOCALAPPDATA,'Temp','sage-live-'+started+'.json'),JSON.stringify(record))
 })
 app.exit()
}).catch(e=>{console.error(e.message.slice(0,200));app.exit(1)})
