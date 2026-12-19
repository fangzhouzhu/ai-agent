const {app}=require('electron'),fs=require('fs'),path=require('path'),os=require('os')
app.setPath('userData',path.join(app.getPath('appData'),'centibot'))
app.whenReady().then(async()=>{
 const {createTsLoader}=await import('./lib/load-typescript.mjs')
 const overrides={}
 const load=createTsLoader(overrides,{TextDecoder,TextEncoder,Response,Request,Headers,ReadableStream,URLSearchParams,FormData,Blob})
 const root='F:\\learn\\测试工程能力'
 const before=new Set(fs.readdirSync(root).map(f=>f.toLowerCase()))
 const {getModelSettings}=load('src/main/storage.ts')
 const settings=getModelSettings().onlineProfiles.find(p=>p.provider==='OpenRouter'&&new URL(p.baseUrl).origin==='https://openrouter.ai')
 if(!settings?.apiKey)throw Error('No configured OpenRouter profile')
 const {invokeOpenAICompatibleChat:invoke}=load('src/main/openaiCompatible.ts')
 for(const mode of ['tool','text']){
 const r=await invoke({model:'scaledown/toolcall-fast:free',settings,messages:[{role:'system',content:'You are a coding agent. Return complete working source code. No explanations.'},{role:'user',content:'Create forest-play.html using Three.js CDN to animate 3D cats and dogs playing in a forest. Provide full high quality implementation.'}],tools:mode==='tool'?[{type:'function',function:{name:'create_file',description:'Create a new file with full source code',parameters:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}}}]:undefined,maxTokens:8192,onProjectProgress:()=>{},signal:AbortSignal.timeout(60000)})
 console.log(mode,r.finishReason,r.metadata?.outputTokens,r.content.length,r.content.slice(0,260),r.toolCalls.map(c=>[c.function.name,c.function.arguments.length,c.function.arguments.slice(0,240)]))
 }
 app.exit()
}).catch(e=>{console.error(e.message.slice(0,150));app.exit(1)})
