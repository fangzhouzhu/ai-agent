import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const root = process.cwd();
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-composer-ui-'));
const fixture = path.join(root, 'scripts', `.composer-${process.pid}.tsx`);
const html = path.join(root, `.composer-${process.pid}.html`);
const electronFile = path.join(output, 'capture.cjs');
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`);
fs.writeFileSync(fixture, `import React, {useState} from 'react'; import {createRoot} from 'react-dom/client'; import MessageBubble from '../src/renderer/src/components/MessageBubble'; import {ChatComposer,createComposerDraft} from '../src/renderer/src/components/InputBar'; import Dialog from '../src/renderer/src/components/AppDialogProvider'; import '../src/renderer/src/styles/global.css';
import ChatArea from '../src/renderer/src/components/ChatArea'; import ProjectWorkbench from '../src/renderer/src/components/ProjectWorkbench'; import {Action} from '../src/renderer/src/components/Workbench'; import desk from '../src/renderer/src/components/Workbench.module.css';
window.modes={regular:'auto',task:'full'};
window.electronAPI={
  workspaces:{list:async()=>[{id:'a',root:'project-a',approvalMode:window.projectMode}],update:async(id,value)=>{window.projectMode=value;return window.electronAPI.workspaces.list()}},
  approvalMode:{getSettings:async()=>({...window.modes}),set:async(mode,scope)=>window.modes[scope]=mode},
  getModelDetails:async ({model,profileId})=>{
    if(model==='test'&&!profileId)return {type:'对话',quantization:'Q4_K_M',context:8192};
    if(model!=='allowed'||profileId!=='api')return undefined;
    if(window.failModelDetails){window.failModelDetails=false;throw new Error('fixture failure')}
    return {name:'DeepSeek 测试模型',context:131072,maxOutput:16384,capabilities:['视觉输入','工具调用']};
  },
};
function ProjectActivity(){
  const [pin,setPin]=useState(false);const [generating,setGenerating]=useState(false);const [store]=useState(createComposerDraft);window.setGenerating=setGenerating;window.showPin=()=>setGenerating("draft");
  return <section id="project-activity" hidden style={{position:'fixed',inset:0,width:'min(100%, var(--project-activity-width, 1000px))',zIndex:20,background:'var(--ui-bg-page)'}}>
    <div style={{display:'flex',flexDirection:'column',height:'100%'}}>
      <ProjectWorkbench project={{id:'one',name:'很长的项目名称'.repeat(15)}} conversationTitle={'很长的会话标题'.repeat(15)}
        action={<Action icon="sidebar" label="展开工作区" className={desk.workspaceToggle} data-open-workbench aria-expanded={false} />}>
        <ChatArea messages={[{id:'example-user',role:'user',content:'生成页面'},
          {id:'example-answer',role:'assistant',content:generating?'':'已完成',isStreaming:generating,
            toolCalls:[{toolName:'project_model_round',input:{phase:'连接重试 2/3'}}]}]}
          isLoading={generating} isGenerating={generating} />
      </ProjectWorkbench>
      {generating && <ChatComposer store={store} projects={[]} isLoading={generating===true} keepDocuments={pin} onKeepDocuments={setPin} onAbort={()=>setGenerating(false)}
        ragFiles={[{id:'attached',name:'qa.txt',chunks:1}]} skills={[]} localModels={[]} onlineModelCandidates={[]}
        modelConfig={{chat:{provider:'ollama',model:'test'},onlineProfiles:[]}} />}
    </div>
  </section>;
}
function Fixture(){const [extra,setExtra]=useState([]);window.addSkills=setExtra;const [activity,setActivity]=useState(null);window.setActivity=setActivity;const [project,setProject]=useState(null);const [kb,setKb]=useState(null);const [sent,setSent]=useState(false);window.resetSent=()=>setSent(false);const [kbState,setKbState]=useState('loading');window.setKbState=setKbState;const [store]=useState(()=>{const draft=createComposerDraft();draft.update(prev=>({...prev,input:'第一行\\n第二行'}));return draft});
const source='~~~js\\n'+'const sample = Math.random() // 示例\\n'.repeat(120)+'~~~';
const mediumSource='~~~js\\n'+'const sample = Math.random() // 示例\\n'.repeat(300)+'~~~';
const longSource='~~~js\\n'+'const example = 1;\\n'.repeat(1500)+'~~~';
return <div style={{height:'100vh',display:'flex',flexDirection:'column',justifyContent:'flex-end'}}><div style={{overflow:'auto',minHeight:0}}><React.Profiler id="history" onRender={()=>window.historyRenders=(window.historyRenders||0)+1}>
{[source,mediumSource,longSource].map((content,i)=><MessageBubble key={i} message={{id:String(i),role:'assistant',content}} isLoading={false} isLast={false} onCopy={()=>{}} onEdit={()=>{}} onRegenerate={()=>{}} />)}
{(activity==='plain'||activity==='project') && <div id="reply-result" style={{width:280,maxWidth:'100%'}}><MessageBubble message={{id:'result',role:'assistant',createdAt:Date.now(),content:'已完成',durationMs:55000,firstTokenMs:1200,
  toolCalls:activity==='project'?[{toolName:'run_project_command',input:{command:'git status'}}]:[]}}
  isLoading={false} isLast onCopy={()=>{}} onEdit={()=>{}} onRegenerate={()=>{}} /></div>}
{activity==='done' && <div id="user-actions"><MessageBubble message={{id:'prompt',role:'user',createdAt:new Date(2026,0,1,12,19).getTime(),content:window.editPrompt || '12+34'}}
  isLoading={false} isLast onCopy={()=>{}} onEdit={()=>{}} onRegenerate={()=>{}} /></div>}
{activity && activity!=='plain' && activity!=='project' && <div id="reply-activity"><MessageBubble message={{id:'activity',role:'assistant',createdAt:new Date(2026,0,1,12,20).getTime(),
  content:activity==='done'?'结果是 46。':'',durationMs:activity==='done'?7000:undefined,isStreaming:activity!=='done',
  modelInfo:{model:'custom/'+ 'very-long-model-name'.repeat(30),scene:'Agent/工具',diagnostics:{toolTotalMs:6500}},
  toolCalls:activity==='waiting'?[]:[{toolName:'calculator',input:{expression:'12+34'}}],
  toolResults:activity==='done'?[{toolName:'calculator',result:'46'}]:[]}}
  isLoading={activity!=='done'} isLast={false} onCopy={()=>{}} onEdit={()=>{}} onRegenerate={()=>{}} /></div>}
<section id="interrupted-reply" hidden style={{width:280,maxWidth:'100%'}}>
  <MessageBubble message={{id:'interrupted',role:'assistant',content:'已收到的正文。',isError:true,
    replyError:{message:'模型流式读取空闲超时。\\n诊断 '+ 'x'.repeat(160),retryWithoutTools:true}}}
    isLoading={false} isLast={false} onCopy={message=>window.copiedReply=message.content} onEdit={()=>{}}
    onRegenerate={id=>window.retriedReply=id} />
</section>
</React.Profiler></div><ProjectActivity />
<ChatComposer key={project||'none'} store={store} projects={[{id:'a',name:'ai-agent',root:'project-a'},{id:'b',name:'moneyBoom'}]} selectedProjectId={project} onSelectProject={sent?undefined:setProject} knowledgeBases={kbState==='ready'?[{id:'kb1',name:'产品手册'},{id:'kb2',name:'项目资料'.repeat(24)}]:[]} selectedKnowledgeBaseId={kb} onSelectKnowledgeBase={sent?undefined:setKb} knowledgeState={kbState} onRetryKnowledge={()=>setKbState('ready')} onNewProject={()=>{window.created=true}} projectMode={!!project} onSend={(text)=>{window.sent={text,project,kb};setSent(true)}} onAbort={()=>{}} isLoading={false} isRagProcessing={false} ragStatusText="" ragFiles={[]} onPickFiles={()=>{}} onRemoveFile={()=>{}} modelConfig={{chat:{provider:'openai-compatible',model:'model-74'},agent:{provider:'openai-compatible',model:'model-74'},rag:{provider:'openai-compatible',model:'model-74'},onlineProfiles:[{id:'api',name:'DeepSeek 工作',provider:'DeepSeek',baseUrl:'https://example.invalid',apiKey:'fixture',chatModel:'allowed',models:['allowed','blocked','custom/example:free','deepseek-ai/DeepSeek-V3',...Array.from({length:75},(_,i)=>'model-'+i)],disabledModels:['blocked']},{id:'zhipu',name:'智谱项目',provider:'智谱 AI',baseUrl:'https://example.invalid',apiKey:'fixture-zhipu',chatModel:'glm-4.5',models:['glm-4.5','glm-4.7','glm-5.3-flash'],modelConfigs:{'glm-5.3-flash':{thinking:'disabled'}}},{id:'sf',name:'硅基流动',provider:'SiliconFlow',baseUrl:'https://api.siliconflow.cn/v1',apiKey:'fixture-sf',models:['LoRA/Qwen/Qwen2.5-72B-Instruct','deepseek-ai/DeepSeek-V3','BAAI/bge-m3','Pro/BAAI/bge-m3']},{id:'or',name:'OpenRouter',provider:'OpenRouter',baseUrl:'https://openrouter.ai/api/v1/',apiKey:'fixture-or',models:['openrouter/auto','openrouter/free','example/model:free']},{id:'off',name:'停用 API',provider:'Custom',enabled:false,chatModel:'hidden',models:['hidden']}],activeOnlineProfileId:'api'}} localModels={['test']} onlineModelCandidates={[]} skills={[...extra,{id:'one',name:'review',description:'检查',enabled:true},{id:'off',name:'hidden',description:'隐藏',enabled:false}]} onUpdateRoute={()=>{window.routeUpdated=true}} onUpdateModelThinking={(...args)=>{window.thinking=args}} onApplyOnlineProfile={(id,model)=>{window.applied={id,model}}} /></div>};document.body.style.margin='0';createRoot(document.getElementById('root')).render(<Dialog><Fixture/></Dialog>);`);
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`;
  fs.writeFileSync(electronFile, `const {app,BrowserWindow}=require('electron'); const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',path.join(${JSON.stringify(output)},'profile'));app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1120,height:840,webPreferences:{offscreen:true,sandbox:true,backgroundThrottling:false}});const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});try{await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await win.webContents.executeJavaScript('Boolean(document.querySelector("textarea"))'))break;await new Promise(r=>setTimeout(r,50));}
const js=code=>win.webContents.executeJavaScript(code).catch(error=>{console.error(code,errors);throw error}); const wait=()=>new Promise(r=>setTimeout(r,100));
await wait();
assert.equal(await js('getComputedStyle(document.querySelector("pre > code")).color'),'rgb(220, 227, 238)');
assert.ok(await js('document.querySelector("pre > code").childElementCount > 0'));
assert.equal(await js('document.querySelectorAll("pre > code")[1].childElementCount'),0);
assert.equal(await js('document.querySelectorAll("pre > code")[2].childElementCount'),0);
const savedInput=await js('document.querySelector("textarea").value');
await js('window.addSkills([...Array.from({length:7},(_,i)=>({id:String(i),name:"other"+i,description:"QA-RE",enabled:true})),{id:"qa",name:"QA-REVIEW-42",description:"",enabled:true,keywords:["蓝桥核验"]}])');
await wait();
for (const query of ['/QA-RE','#qa-re','@QA-RE','/蓝桥']) {
  await js('document.querySelector("textarea").select()');
  await win.webContents.insertText(query);await wait();
  assert.equal(await js('document.querySelector("[role=option]")?.getAttribute("aria-label")'),'插入技能 QA-REVIEW-42');
}
await js('window.addSkills([])');await wait();
assert.equal(await js('document.querySelectorAll("[role=option]").length'),0);
await js('document.querySelector("textarea").select()');
await win.webContents.insertText(savedInput);await wait();
const initialDraft=await js('document.querySelector("textarea").value');
await js('document.querySelector("textarea").select()');
for (const prefix of ['/', '#']) {
  await win.webContents.insertText(prefix);
  await wait();
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[role=option]")).map(el=>el.innerText.includes("review"))'),[true]);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  await wait();
  assert.equal(await js('document.querySelectorAll("[role=option]").length'),0);
  await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"");el.dispatchEvent(new Event("input",{bubbles:true}));})()');
  await wait();
}
await win.webContents.insertText('/rev');
await wait();
win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});
await wait();
assert.ok(await js('!!document.querySelector("[aria-label^=移除技能]")'));
assert.equal(await js('document.querySelector("textarea").value'),'');
win.webContents.sendInputEvent({type:'keyDown',keyCode:'Backspace'});
await wait();
assert.equal(await js('document.querySelector("[aria-label^=移除技能]")'),null);
await win.webContents.insertText(initialDraft);await wait();
const before=await js('window.historyRenders');
await js('document.querySelector("textarea").focus()');
for (const char of '直接输入测试长对话') await win.webContents.insertText(char);
await wait();
assert.equal(await js('window.historyRenders'),before);
assert.ok(await js('document.querySelector("textarea").value.includes("直接输入测试长对话")'));
await js('(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,el.value.replace("直接输入测试长对话",""));el.dispatchEvent(new Event("input",{bubbles:true}));})()');
await wait();
const click=async text=>{await js('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+')?.click()');await wait()};
await click('帮我批准');
await js('document.querySelector("[role=option][title=请求批准]").click()');await wait();
assert.deepEqual(await js('window.modes'),{regular:'ask',task:'full'});
const noModeSwitch = async () => assert.equal(await js('Array.from(document.querySelectorAll("button")).some(b=>["任务","对话","项目"].includes(b.textContent.trim()))'),false);
await noModeSwitch();
await click('选择项目/知识库');assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索项目');
await js('(()=>{const el=document.querySelector("input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"money");el.dispatchEvent(new Event("input",{bubbles:true}));})()');await wait();
assert.equal(await js('document.querySelectorAll("[role=option]").length'),3);
await click('moneyBoom');assert.equal(await js('document.querySelector("textarea").value'),'第一行\\n第二行');
assert.equal(await js('document.querySelector("[aria-label=常规审批模式]").textContent.trim()'),'请求批准');
await noModeSwitch();
await click('moneyBoom');await js('document.querySelector("input").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');await wait();assert.equal(await js('Boolean(document.querySelector("[role=dialog]"))'),false);
await click('moneyBoom');await click('不在项目中工作');assert.equal(await js('document.querySelector("textarea").value'),'第一行\\n第二行');
await click('选择项目/知识库');
assert.equal(await js('document.querySelector("input[aria-label=搜索项目]").value'), '');
assert.equal(await js('document.querySelectorAll("[role=option]").length'),4);
await win.webContents.capturePage();await wait();
fs.writeFileSync(path.join(${JSON.stringify(output)},'project-menu.png'),(await win.webContents.capturePage()).toPNG());
await click('新建项目');assert.equal(await js('window.created'),true);
await click('选择项目/知识库');await click('ai-agent');
await click('ai-agent');
assert.deepEqual(await js('Array.from(document.querySelectorAll("[role=tab]")).map(tab=>tab.textContent)'), ['项目','知识库']);
await js('document.querySelector("[role=tab][aria-selected=true]").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');await wait();
assert.equal(await js('document.activeElement.textContent'),'知识库');
assert.match(await js('document.querySelector("[role=tabpanel]").textContent'),/正在读取知识库/);
await js('window.setKbState("error")');await wait();
assert.match(await js('document.querySelector("[role=tabpanel] [role=alert]").textContent'),/读取知识库失败/);
await js('document.querySelector("[role=tabpanel] [role=alert] + button").click()');await wait();
await js('document.querySelector("[role=tab][aria-selected=true]").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))');
assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索知识库');
await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}));document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');await wait();
assert.match(await js('document.activeElement.getAttribute("aria-label")'),/ai-agent.*产品手册/);
await js('document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');await wait();
assert.equal(await js('document.activeElement.textContent.trim()'),'取消');
await click('取消');
assert.equal(await js('document.querySelector("textarea").value'),'第一行\\n第二行');
await js('document.querySelector("button[title=发送消息]").click()');await wait();
await click('信任并继续');
assert.equal(await js('window.projectMode'),'ask');
assert.equal((await js('window.sent')).project,'a');assert.equal((await js('window.sent')).kb,'kb1');
assert.equal(await js('Boolean(document.querySelector("button[aria-label^=选择项目]"))'),false);
await js('window.resetSent()');await wait();
await js('window.beforeComposer=document.querySelector("textarea").getBoundingClientRect().top;window.beforeScroll=[];for(var el=document.querySelector("textarea");el;el=el.parentElement)window.beforeScroll.push(el.scrollTop)');
await js('document.querySelector("button[aria-label=聊天模型]").click()');await wait();
assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
assert.equal(await js('document.querySelector("textarea").getBoundingClientRect().top'),await js('window.beforeComposer'));
assert.equal(await js('(()=>{const scroll=[];for(var el=document.querySelector("textarea");el;el=el.parentElement)scroll.push(el.scrollTop);return JSON.stringify(scroll)===JSON.stringify(window.beforeScroll)})()'),true);
assert.equal(await js('(()=>{const menu=document.querySelector("[role=dialog][aria-label=聊天模型]").getBoundingClientRect();return menu.top>=0&&menu.bottom<=document.querySelector("button[aria-label=聊天模型]").getBoundingClientRect().top})()'),true);
assert.equal(await js('Array.from(document.querySelectorAll("[role=option]")).some(el=>/blocked|hidden|停用 API/.test(el.textContent))'),false);
assert.equal(await js('document.querySelectorAll("[role=listbox] [role=group]").length'),5);
assert.equal(await js('document.querySelector("[role=listbox]").textContent.includes("在线预设")'),false);
assert.equal(await js('document.querySelectorAll("[role=listbox] [aria-selected=true]").length'),1);
await js('Promise.all(Array.from(document.querySelectorAll("[role=group] img"),img=>img.decode()))');
await win.webContents.capturePage();await wait();
fs.writeFileSync(path.join(path.dirname(app.getPath('userData')),'model-groups.png'),(await win.webContents.capturePage()).toPNG());
const modelMenu = '[role=dialog][aria-label=聊天模型]';
const scrollModelMenu = async (role, horizontal) => {
  const selector = JSON.stringify(modelMenu+' [role='+role+']');
  if (horizontal) {
    assert.equal(await js('getComputedStyle(document.querySelector('+selector+')).scrollbarWidth'), 'none');
    const tabStrip = await js('(()=>{const list=document.querySelector('+selector+');return {width:list.clientWidth,scrollWidth:list.scrollWidth,shellWidth:list.parentElement.clientWidth,rightButton:!!list.nextElementSibling}})()');
    assert.ok(tabStrip.rightButton, JSON.stringify(tabStrip));
    await js('document.querySelector('+JSON.stringify(modelMenu+' [aria-label="向右滚动配置"]')+').click()');
    await wait();
    assert.ok(await js('document.querySelector('+selector+').scrollLeft>0'), 'tabs should scroll with the right arrow');
    assert.equal(await js('Boolean(document.querySelector('+JSON.stringify(modelMenu)+'))'), true);
    await js('document.querySelector('+JSON.stringify(modelMenu+' [aria-label="向左滚动配置"]')+').click()');
    await wait();
    assert.equal(await js('document.querySelector('+selector+').scrollLeft'),0);
    return;
  }
  const bar = await js('(()=>{const el=document.querySelector('+selector+');const r=el.getBoundingClientRect();return {x:r.left,y:r.top,w:el.clientWidth,h:el.clientHeight,right:r.right,bottom:r.bottom}})()');
  const gutter = horizontal ? bar.bottom-bar.y-bar.h : bar.right-bar.x-bar.w;
  assert.ok(gutter>=4, 'Expected a scrollbar for '+role);
  const x = Math.floor(horizontal ? bar.right-25 : bar.right-gutter/2);
  const y = Math.floor(horizontal ? bar.bottom-gutter/2 : bar.bottom-25);
  win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x,y});
  win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x,y});
  await wait();
  assert.equal(await js('Boolean(document.querySelector('+JSON.stringify(modelMenu)+'))'),true);
  await js('document.querySelector('+selector+').scrollBy('+(horizontal ? '110,0' : '0,96')+')');
  await wait();
  assert.ok(await js('document.querySelector('+selector+').'+(horizontal ? 'scrollLeft' : 'scrollTop')+'>0'), role+' should scroll independently');
};
const headerBounds = () => js('(()=>{const menu=document.querySelector('+JSON.stringify(modelMenu)+');return Array.from(menu.querySelectorAll("[role=tablist], [data-select-search], [role=listbox]"),el=>el.getBoundingClientRect().toJSON())})()');
win.webContents.focus();
const resizeModelMenu = width => js('document.querySelector('+JSON.stringify(modelMenu)+').style.width='+JSON.stringify(width)+';window.dispatchEvent(new Event("resize"))');
await resizeModelMenu('700px');await wait();
assert.equal(await js('Boolean(document.querySelector('+JSON.stringify(modelMenu+' [aria-label="向右滚动配置"]')+'))'),false);
await resizeModelMenu('270px');await wait();
const headerBeforeScroll = await headerBounds();
await scrollModelMenu('tablist',true);
await scrollModelMenu('listbox',false);
assert.deepEqual(await headerBounds(),headerBeforeScroll);
assert.equal(await js('(()=>{const menu=document.querySelector('+JSON.stringify(modelMenu)+');const tabs=menu.querySelector("[role=tablist]");const list=menu.querySelector("[role=listbox]");tabs.scrollLeft=0;return tabs.querySelector("[role=tab]").offsetHeight>=34&&list.scrollTop>30&&menu.scrollTop===0})()'),true);
await js('document.querySelector('+JSON.stringify(modelMenu+' input[type=search]')+').focus({preventScroll:true})');
await win.webContents.capturePage();await wait();
fs.writeFileSync(path.join(path.dirname(app.getPath('userData')),'model-menu.png'),(await win.webContents.capturePage()).toPNG());
const modelOptions=()=>js('Array.from(document.querySelectorAll("[role=listbox] [role=option]"),el=>el.textContent.trim())');
const pressModelKey=key=>js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:'+JSON.stringify(key)+',bubbles:true}))');
assert.deepEqual(await js('Array.from(document.querySelectorAll("[aria-label=硅基流动] img"),img=>[img.width,img.getAttribute("src").split("/").at(-1)])'),[[18,'siliconcloud-color.svg'],[14,'qwen-color.svg'],[14,'deepseek-color.svg']]);
await win.webContents.insertText('硅基流动 千问');await wait();
assert.deepEqual(await modelOptions(),['LoRA/Qwen/Qwen2.5-72B-Instruct价格待确认']);
assert.match(await js('document.querySelector("button[aria-label=聊天模型]").textContent'),/model-74/);
await pressModelKey('ArrowDown');
assert.equal(await js('document.activeElement.getAttribute("role")'),'option');
await pressModelKey('ArrowUp');
assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
await pressModelKey('Escape');
assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'聊天模型');
await pressModelKey('ArrowDown');await wait();
assert.equal(await js('document.activeElement.value'),'');
const billingFor=title=>js('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title==='+JSON.stringify(title)+')?.querySelector("[data-billing]")?.textContent ?? null');
assert.equal(await billingFor('硅基流动 · BAAI/bge-m3'),'免费');
assert.equal(await billingFor('硅基流动 · Pro/BAAI/bge-m3'),'收费');
assert.equal(await billingFor('硅基流动 · deepseek-ai/DeepSeek-V3'),'收费');
assert.equal(await billingFor('DeepSeek 工作 · deepseek-ai/DeepSeek-V3'),null);
assert.equal(await billingFor('本地模型 · test'),'免费');
assert.equal(await billingFor('OpenRouter · example/model:free'),'免费');
assert.equal(await billingFor('OpenRouter · openrouter/free'),'免费');
assert.equal(await billingFor('OpenRouter · openrouter/auto'),null);
assert.equal(await billingFor('DeepSeek 工作 · custom/example:free'),null);
await win.webContents.insertText('DeepSeek 工作 allowed');await wait();
await pressModelKey('ArrowDown');await pressModelKey('Enter');await wait();
assert.deepEqual(await js('window.applied'),{id:'api',model:'allowed'});
assert.equal(await js('Boolean(window.routeUpdated)'),false);
win.webContents.debugger.attach();
const moveMouse = (x,y)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
for (const [width, height] of [[1000,600],[560,600]]) {
  win.setSize(width,height);await wait();
  for (const theme of ['light','dark']) {
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    win.webContents.focus();
    const checkReplyTime = async id => {
      const [actionsRight,timeLeft] = await js('(()=>{const reply=document.getElementById('+JSON.stringify(id)+');return [reply.querySelector("[aria-label=更多回答操作]").getBoundingClientRect().right,reply.querySelector("time").getBoundingClientRect().left]})()');
      assert.equal(timeLeft-actionsRight,8,'模型回复时间紧跟在更多操作按钮右侧');
    };
    await moveMouse(1,1);
    for (const kind of ['plain','project']) {
      await js('window.setActivity('+JSON.stringify(kind)+')');await wait();
      assert.doesNotMatch(await js('document.querySelector("#reply-result").innerText'),/重试|重新生成/);
      assert.equal(await js('document.querySelector("#reply-result summary")?.textContent'),kind==='project'?'用时 55秒':undefined);
      assert.ok(await js('!!document.querySelector("#reply-result [aria-label=更多回答操作]")'));
      assert.equal(await js('getComputedStyle(document.querySelector("#reply-result time").parentElement).opacity'),'1','最后一条回复无需悬停即可操作');
      await checkReplyTime('reply-result');
      const timeOpacity='getComputedStyle(document.querySelector("#reply-result time")).opacity';
      assert.equal(await js(timeOpacity),'0','最新回复默认隐藏时间');
      const point=await js('(()=>{const el=document.querySelector("#reply-result [aria-label=更多回答操作]");el.scrollIntoView({block:"center"});const r=el.getBoundingClientRect();return [Math.round(r.left+8),Math.round(r.top+8)]})()');
      await moveMouse(...point);await wait();
      assert.equal(await js(timeOpacity),'1','移入最新回复显示时间');
      await moveMouse(1,1);await wait();
      assert.equal(await js(timeOpacity),'0','移出最新回复隐藏时间');
    }
    await js('window.setActivity("waiting")');await wait();
    assert.doesNotMatch(await js('document.querySelector("#reply-activity").textContent'),/用时/);
    assert.match(await js('document.querySelector("#reply-activity [role=status]").textContent'),/等待模型响应/);
    await js('window.setActivity("tool")');await wait();
    assert.match(await js('document.querySelector("#reply-activity [role=status]").textContent'),/计算器.*12\\+34/);
    await js('window.setActivity("done")');await wait();
    assert.equal(await js('document.querySelector("#reply-activity [role=status]")'),null);
    assert.doesNotMatch(await js('document.querySelector("#reply-activity").innerText'),/计算器|工具执行|首字响应/);
    assert.doesNotMatch(await js('document.querySelector("#reply-activity").textContent'),/12\\+34|处理方式/);
    assert.match(await js('document.querySelector("#reply-activity summary").textContent'),/^用时 7秒$/);
    await js('document.querySelector("#reply-activity summary").click()');
    await wait();
    assert.match(await js('document.querySelector("#reply-activity").innerText'),/计算器.*12\\+34.*已完成/s);
    await js('document.querySelector("#reply-activity [aria-label=执行过程] summary").click()');
    assert.equal(await js('document.querySelector("#reply-activity pre").innerText'),'46');
    await js('document.querySelector("#reply-activity summary").click()');
    const copyReply='document.querySelector("#reply-activity [aria-label=复制消息]")';
    await js('document.querySelector("textarea").focus();'+copyReply+'.scrollIntoView({block:"center"})');await wait();
    const footer=copyReply+'.parentElement.parentElement';
    const footerOpacity='getComputedStyle('+footer+').opacity';
    assert.doesNotMatch(await js(footer+'.innerText'),/custom|用时/);
    await moveMouse(1,await js('innerHeight-2'));await wait();
    assert.equal(await js(footerOpacity),'0','鼠标移出时隐藏回复操作');
    assert.equal(await js('document.querySelector("#reply-activity time").textContent'),'12:20');
    await checkReplyTime('reply-activity');
    const userTime='document.querySelector("#user-actions time")';
    assert.equal(await js(userTime+'.textContent'),'12:19');
    const userOpacity='getComputedStyle('+userTime+'.parentElement).opacity';
    assert.equal(await js(userOpacity),'0');
    const userPoint=await js('(()=>{const r='+userTime+'.getBoundingClientRect();return [Math.round(r.left+2),Math.round(r.top+2)]})()');
    await moveMouse(...userPoint);await wait();
    assert.equal(await js(userOpacity),'1','鼠标移入时显示用户消息时间');
    const replyHeight=await js('document.querySelector("#reply-activity").offsetHeight');
    const replyPoint=await js('(()=>{const r=document.querySelector("#reply-activity .markdown-body").getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+8)}})()');
    await moveMouse(replyPoint.x,replyPoint.y);await wait();
    assert.equal(await js(footerOpacity),'1','悬停回复正文时显示回复操作');
    assert.equal(await js('document.querySelector("#reply-activity").offsetHeight'),replyHeight);
    const buttonPoint=await js('(()=>{const r='+copyReply+'.getBoundingClientRect();return [Math.round(r.x+4),Math.round(r.y+r.height/2)]})()');
    await moveMouse(...buttonPoint);await wait();
    assert.notEqual(await js('getComputedStyle('+copyReply+').backgroundColor'),'rgba(0, 0, 0, 0)');
    assert.equal(await js('getComputedStyle('+copyReply+').borderRadius'),'50%');
    const icons=await js('Array.from(document.querySelectorAll("#user-actions button svg, #reply-activity [aria-label=复制消息] svg, #reply-activity [aria-label=更多回答操作] svg"),svg=>{const s=getComputedStyle(svg);return [s.stroke,s.strokeWidth,svg.getBoundingClientRect().width]})');
    assert.equal(icons.length,4);
    for(const icon of icons) assert.deepEqual(icon,[icons[0][0],"1.875px",16]);
    // Keep the pointer off the model menu during the keyboard checks below.
    await moveMouse(1,1);
    assert.equal(await js('document.querySelector("#reply-activity [aria-label=重试]")'),null);
    await js('document.querySelector("#reply-activity [aria-label=更多回答操作]").click()');await wait();
    await js('document.querySelector("[role=menuitem]").click()');await wait();
    assert.match(await js('document.querySelector("#reply-activity").innerText'), /custom.*用时 7秒/s);
    await js('document.querySelector("#reply-activity [aria-label=关闭回答信息]").click()');await wait();
    assert.ok(await js('document.querySelector("#reply-activity").scrollWidth <= document.querySelector("#reply-activity").clientWidth'));
    await js('window.setActivity(null)');await wait();
    await js('window.editPrompt=Array(5).fill("请整理本周阅读记录").join(String.fromCharCode(10));window.setActivity("done")');await wait();
    await js('document.querySelector("#user-actions [aria-label=编辑消息]").click()');await wait();
    const editor='document.querySelector("#user-actions textarea")';
    assert.ok(await js(editor+'.offsetHeight > 100 && '+editor+'.scrollHeight <= '+editor+'.clientHeight + 1'), '打开编辑时显示完整的五行原文');
    const editText=async text=>{
      await js('Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call('+editor+','+JSON.stringify(text)+');'+editor+'.dispatchEvent(new Event("input",{bubbles:true}))');
      await wait();
    };
    await editText('长消息自动换行'.repeat(200));
    assert.ok(await js(editor+'.offsetHeight <= innerHeight * .36 + 1 && '+editor+'.scrollHeight > '+editor+'.clientHeight'), '超长消息在框内滚动');
    await editText('短消息');
    assert.ok(await js(editor+'.offsetHeight < 60'), '删减后恢复单行高度');
    await js(editor+'.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');await wait();
    assert.equal(await js(editor),null);
    await js('delete window.editPrompt;window.setActivity(null)');await wait();
    await js('window.thinking=null;document.querySelector("[aria-label=聊天模型]").click()');await wait();
    for(let i=0;i<5;i++){if(await js('document.activeElement.getAttribute("aria-label")==="搜索模型"'))break;await wait()}
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
    assert.equal(await js('getComputedStyle(document.activeElement).borderTopWidth'),'1px');
    assert.equal(await js('getComputedStyle(document.activeElement).boxShadow'),'none');
    const selectModelTab = label => js('Array.from(document.querySelectorAll("[aria-label=聊天模型] [role=tab]")).find(tab=>tab.textContent==='+JSON.stringify(label)+').click()');
    await resizeModelMenu('270px');await wait();
    const freeSwitch = '[aria-label=聊天模型] [role=switch]';
    await win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});await wait();
    assert.equal(await js('document.activeElement.matches('+JSON.stringify(freeSwitch)+')'),true);
    await win.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});await wait();
    await win.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});await wait();
    assert.equal(await js('document.activeElement.checked'),true);
    assert.deepEqual(await modelOptions(),['test免费','BAAI/bge-m3免费','openrouter/free免费','example/model:free免费']);
    await selectModelTab('DeepSeek 工作');await wait();
    assert.deepEqual(await modelOptions(),[]);
    assert.equal(await js('document.querySelector("[aria-label=聊天模型] [role=status]").textContent'),'未找到匹配的免费模型');
    for (const checked of [false,true]) {
      await wait();
      const {x,y,hit,size}=await js([
        '(()=>{const input=document.querySelector('+JSON.stringify(freeSwitch)+');',
        'const track=input.nextElementSibling;',
        'const r=track.firstElementChild.getBoundingClientRect();',
        'const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);',
        'return {x,y,hit:document.elementFromPoint(x,y)===input,size:[track.offsetWidth,track.offsetHeight,r.width]}})()',
      ].join(''));
      assert.deepEqual(size,[32,18,12]);
      for (const type of ['mouseDown','mouseUp']) win.webContents.sendInputEvent({type,button:'left',clickCount:1,x,y});
      await wait();
      assert.equal(await js('document.querySelector('+JSON.stringify(freeSwitch)+')?.checked'),checked,'点击仅免费圆点应切换筛选并保持菜单打开');
      assert.ok(hit,'圆点应该命中开关输入控件');
      assert.equal((await modelOptions()).length===0,checked);
    }
    await moveMouse(1,1);await wait();
    await js('document.querySelector("[aria-label=聊天模型] [role=tab][aria-selected=true]").focus()');
    await pressModelKey('End');await wait();
    assert.equal(await js('document.activeElement.textContent'),'OpenRouter');
    assert.equal(await js('document.activeElement.getAttribute("aria-selected")'),'true');
    assert.equal(await js('(()=>{const tab=document.activeElement.getBoundingClientRect();const strip=document.activeElement.parentElement.getBoundingClientRect();return tab.left>=strip.left-1&&tab.right<=strip.right+1})()'),true);
    assert.deepEqual(await modelOptions(),['openrouter/free免费','example/model:free免费']);
    await pressModelKey('ArrowDown');await wait();
    await win.webContents.insertText('example');await wait();
    assert.deepEqual(await modelOptions(),['example/model:free免费']);
    await selectModelTab('硅基流动');await wait();
    assert.deepEqual(await modelOptions(),[]);
    await js('document.querySelector('+JSON.stringify(freeSwitch)+').click()');
    await selectModelTab('全部');await wait();
    await js('document.querySelector("[aria-label=聊天模型] input[type=search]").focus();document.activeElement.select()');
    await win.webContents.insertText('没有此模型');await wait();
    assert.deepEqual(await modelOptions(),[]);
    assert.equal(await js('document.querySelector("[aria-label=聊天模型] [role=status]").textContent'),'未找到匹配的模型');
    await pressModelKey('Enter');
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});await wait();
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'向右滚动配置');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});await wait();
    assert.equal(await js('document.activeElement.getAttribute("role")'),'tab');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});await wait();
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'聊天模型');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});await wait();
    assert.equal(await js('document.activeElement.getAttribute("role")'),'tab');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});await wait();
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'向右滚动配置');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});await wait();
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
    await pressModelKey('Escape');
    await js('document.querySelector("button[aria-label=聊天模型]").click()');await wait();
    await win.webContents.insertText('硅基流动 免费');await wait();
    assert.deepEqual(await modelOptions(),['BAAI/bge-m3免费']);
    const menuLeftBeforeDetail = (await headerBounds())[0].left;
    await pressModelKey('ArrowDown');
    if(width===1000) assert.equal((await headerBounds())[0].left,menuLeftBeforeDetail);await wait();await pressModelKey('ArrowRight');
    assert.equal(await js('document.activeElement.textContent'),'查看官方价格');
    assert.equal(await js('document.activeElement.href'),'https://www.siliconflow.cn/models/BAAI%2Fbge-m3');
    assert.match(await js('document.querySelector("[aria-label=模型配置]").textContent'),/向量嵌入.*8,192 tokens.*免费/);
    assert.ok(await js('(()=>{const r=document.querySelector("[aria-label=模型配置]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()'));
    await pressModelKey('ArrowLeft');
    assert.equal(await js('document.activeElement.getAttribute("role")'),'option');
    await pressModelKey('Escape');
    await js('document.querySelector("button[aria-label=聊天模型]").click()');await wait();
    await win.webContents.insertText('硅基流动 收费');await wait();
    await pressModelKey('ArrowDown');await wait();
    const paidDetails=await js('document.querySelector("[aria-label=模型配置]").textContent');
    assert.ok(paidDetails.includes('收费人民币 / 百万 tokens输入¥2输出¥8缓存命中¥0.2'));
    assert.match(paidDetails,/163,840 tokens.*工具调用/);
    await pressModelKey('Escape');
    await js('document.querySelector("button[aria-label=聊天模型]").click()');await wait();
    await js('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title==="本地模型 · test").focus()');
    for(let i=0;i<10;i++){if(await js('document.querySelector("[aria-label=模型配置]")?.textContent.includes("Q4_K_M")'))break;await wait()}
    assert.match(await js('document.querySelector("[aria-label=模型配置]").textContent'),/8,192 tokens.*Q4_K_M/);
    await js('window.failModelDetails=true;Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title.endsWith(" · allowed")).focus()');
    assert.equal(await js('document.querySelector("[aria-label=模型配置] [role=status]").textContent'),'正在读取模型信息…');
    for(let i=0;i<10;i++){if(await js('document.querySelector("[aria-label=模型配置] [role=status]")?.textContent.includes("读取失败")'))break;await wait()}
    assert.equal(await js('document.querySelector("[aria-label=模型配置] [role=status]").textContent'),'模型信息读取失败');
    await js('(()=>{const retry=Array.from(document.querySelectorAll("[aria-label=模型配置] button")).find(button=>button.textContent==="重试");retry.focus();retry.click()})()');
    for(let i=0;i<10;i++){if(await js('document.querySelector("[aria-label=模型配置]")?.textContent.includes("16,384 tokens")'))break;await wait()}
    await wait();
    assert.match(await js('document.querySelector("[aria-label=模型配置]").textContent'),/DeepSeek 测试模型.*131,072 tokens.*16,384 tokens.*视觉输入.*工具调用/);
    assert.equal(await js('Boolean(document.activeElement.closest("[aria-label=模型配置]"))'),true);
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[aria-label=思考级别] button"),el=>el.textContent)'),['自动','关闭','低','高','极高']);
    const layout=await js('(()=>{const panel=document.querySelector("[aria-label=模型配置]");return {bounds:panel.getBoundingClientRect().toJSON(),levels:Array.from(panel.querySelectorAll("[aria-label=思考级别] button"),button=>button.getBoundingClientRect().toJSON()),height:innerHeight,width:innerWidth}})()');
    assert.ok(layout.bounds.top>=0&&layout.bounds.bottom<=layout.height&&layout.bounds.left>=0&&layout.bounds.right<=layout.width,JSON.stringify(layout));
    assert.ok(layout.levels.every((rect,i,rows)=>rect.top===rows[0].top&&rect.left>=(rows[i-1]?.right??layout.bounds.left)&&rect.right<=layout.bounds.right),JSON.stringify(layout));
    if((width===1000&&theme==='light')||(width===560&&theme==='dark')){
      await win.webContents.capturePage();await wait();
      fs.writeFileSync(path.join(path.dirname(app.getPath('userData')),'model-detail-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
    }
    await js('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title.endsWith("glm-5.3-flash")).focus()');await wait();
    await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');
    assert.equal(await js('document.activeElement.textContent'),'自动');
    assert.equal(await js('document.activeElement.getAttribute("aria-pressed")'),'true');
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[aria-label=模型配置] button"),el=>el.textContent)'),['自动','低','高','极高']);
    assert.ok(await js('(()=>{const r=document.querySelector("[aria-label=模型配置]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()'));
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});await wait();
    assert.equal(await js('document.activeElement.textContent'),'低');
    await js('document.querySelectorAll("[aria-label=模型配置] button")[2].click()');await wait();
    assert.deepEqual(await js('window.thinking'),['zhipu','glm-5.3-flash','high']);
    assert.equal(await js('Boolean(document.querySelector("[role=listbox],[aria-label=模型配置]"))'),false);
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'聊天模型');
    await click('ai-agent / 产品手册');
    assert.equal(await js('document.querySelector("[role=tab][aria-selected=true]").textContent'),'知识库');
    assert.equal(await js('document.querySelector("[role=option][aria-selected=true]").getAttribute("title")'),'产品手册');
    assert.ok(await js('(()=>{const rect=document.querySelector("[role=dialog]").getBoundingClientRect();return rect.top>=0&&rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight})()'));
    fs.writeFileSync(path.join(${JSON.stringify(output)},'knowledge-'+width+'-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
    await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');await wait();
    assert.match(await js('document.activeElement.getAttribute("aria-label")'),/ai-agent.*产品手册/);
  }
}
await click('ai-agent / 产品手册');await click('不使用所选知识库');
await click('ai-agent');await click('知识库');await js('window.setKbState("empty")');await wait();
assert.match(await js('document.querySelector("[role=tabpanel]").textContent'),/暂无知识库/);
await js('document.querySelector("[role=tab][aria-selected=true]").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
win.setSize(560,760);await wait();assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false);
await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
for (const theme of ['light','dark']) {
  await js('document.documentElement.dataset.theme="'+theme+'";document.querySelector("textarea").focus()');
  for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Tab'});
  await wait();
  assert.equal(await js('document.activeElement.tagName'),'BUTTON');
  const idleBorder = await js('getComputedStyle(document.querySelector("textarea").closest("[class*=inner]")).borderTopColor');
  for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Tab',modifiers:['shift']});
  await wait();
  assert.equal(await js('document.activeElement.tagName'),'TEXTAREA');
  const field = await js('(()=>{const s=getComputedStyle(document.activeElement);return [s.backgroundColor,s.borderTopWidth,s.outlineStyle,s.boxShadow]})()');
  assert.deepEqual(field,['rgba(0, 0, 0, 0)','0px','none','none']);
  const shell = await js('(()=>{const s=getComputedStyle(document.activeElement.closest("[class*=inner]"));return {border:s.borderTopColor,width:s.borderTopWidth,shadow:s.boxShadow,bg:s.backgroundColor}})()');
  assert.notEqual(shell.border,idleBorder);
  assert.equal(shell.width,'1px');
  assert.notEqual(shell.shadow,'none');
  if(theme==='light')assert.equal(shell.bg,'rgb(255, 255, 255)');
  assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false);
}
win.setContentSize(1000,600);
for (const theme of ['light','dark']) {
  await js('(()=>{document.documentElement.dataset.theme="'+theme+'";const section=document.querySelector("#interrupted-reply");section.hidden=false;section.querySelector("[aria-label=继续回答]").focus();window.copiedReply=null;window.retriedReply=null})()');
  assert.equal(await js('document.querySelector("#interrupted-reply .markdown-body").textContent.trim()'),'已收到的正文。');
  assert.match(await js('document.querySelector("#interrupted-reply [role=alert]").textContent'),/模型输出超时/);
  for (const type of ['keyDown','char','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Enter'});
  await wait();
  assert.equal(await js('window.retriedReply'),'interrupted');
  assert.equal(await js('document.querySelector("#interrupted-reply").scrollWidth'),280);
  for (const [label, result, value] of [['复制消息','copiedReply','已收到的正文。']]) {
    for (const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Tab'});
    await wait();
    assert.equal(await js('document.activeElement.getAttribute("aria-label")||document.activeElement.textContent.trim()'),label);
    assert.equal(await js('getComputedStyle(document.activeElement.parentElement.parentElement).opacity'),'1','Tab 聚焦时显示回复页脚');
    const focus = await js('(()=>{const s=getComputedStyle(document.activeElement); return [s.outlineWidth,s.boxShadow]})()');
    assert.deepEqual(focus,['1px','none']);
    for (const type of ['keyDown','char','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Enter'});
    await wait();
    assert.equal(await js('window.'+result),value);
  }

}
const motion = value => win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
  features: [{name:'prefers-reduced-motion', value}]
});
for (const [theme, width] of [['light', 1000], ['dark', 310]]) {
  await motion('no-preference');
  await js('(()=>{document.documentElement.dataset.theme='+JSON.stringify(theme)+';const fixture=document.querySelector("#project-activity");fixture.hidden=false;fixture.style.setProperty("--project-activity-width","'+width+'px");window.setGenerating(true);document.activeElement.blur()})()');
  const wave='document.querySelector("#project-activity [aria-label=正在处理请求]")';
  await moveMouse(4,4);await wait();
  assert.equal(await js('document.querySelector("#project-activity").innerText.includes("连接重试 2/3")'),true);
  assert.equal(await js('document.querySelector("#project-activity").innerText.includes("本次回复完成后移除")'),true);
  assert.ok(await js('Boolean(document.querySelector("#project-activity [aria-label^=移除文档]"))'));
  assert.equal(await js('getComputedStyle('+wave+').opacity'),'1');
  fs.writeFileSync(path.join(${JSON.stringify(output)},'generating-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
  // Offscreen rendering keeps the hidden window painting. Check actual frames, not just animationPlayState.
  const checkWave = async () => {
    const frames=[];
    for(let i=0;i<6;i++){
      await wait();
      frames.push(await js('Array.from('+wave+'.querySelectorAll("rect"), bar => {const {top,bottom}=bar.getBoundingClientRect();return {top,bottom,opacity:getComputedStyle(bar).opacity}})'));
    }
    assert.equal(frames[0].length,5);
    const range = values => Math.max(...values)-Math.min(...values);
    for(const frame of frames){
      assert.ok(frame.every(bar=>bar.opacity==='1'));
      assert.ok(range(frame.map(bar=>bar.top))>3,'Bars should move out of phase');
    }
    for(let i=0;i<5;i++){
      assert.ok(range(frames.map(frame=>frame[i].top))>3,'Each bar should rise');
      assert.ok(range(frames.map(frame=>frame[i].bottom))>3,'Each bar should extend downward');
    }
  };
  await checkWave();
  await moveMouse(150,220);
  await motion('reduce');
  await checkWave();
  await motion('no-preference');
  await js('document.documentElement.dataset.reduceMotion="true"');
  await checkWave();
  await js('delete document.documentElement.dataset.reduceMotion');
  const jump='document.querySelector("#project-activity [aria-label=滚动到最新消息]")';
  await moveMouse(4,4);
  await js('window.anchorMessage=document.querySelector("#project-activity [data-message-id=example-user]");anchorMessage.style.minHeight="900px";window.chatScroll=anchorMessage.closest("[data-page]").parentElement.parentElement.parentElement;chatScroll.scrollTop=chatScroll.scrollHeight');
  await wait();
  await js('chatScroll.scrollTop=0');
  await wait();
  assert.ok(await js(jump+'?.contains('+wave+')'),JSON.stringify(await js('[chatScroll.scrollTop,chatScroll.scrollHeight,chatScroll.clientHeight,chatScroll.className]')));
  const visibleIcons='Array.from('+jump+'.querySelectorAll("svg"),svg=>!!svg.getClientRects().length)';
  assert.deepEqual(await js(visibleIcons),[true,false]);
  const center=await js('(()=>{const r='+jump+'.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()');
  await moveMouse(...center);await wait();
  assert.deepEqual(await js(visibleIcons),[false,true]);
  await moveMouse(4,4);await wait();
  assert.deepEqual(await js(visibleIcons),[true,false]);
  await js(jump+'.click()');
  for(let i=0;i<25 && await js('!!'+jump);i++) await wait();
  assert.equal(await js(jump),null);
  assert.ok(await js(wave+'.getClientRects().length'));
  await js('anchorMessage.style.minHeight=""');await wait();
  assert.deepEqual(await js('(()=>{const header=document.querySelector("#project-activity header");const [project,title]=header.querySelectorAll("strong span");const toggle=header.querySelector("[data-open-workbench]");return [Math.round(title.getBoundingClientRect().left-project.getBoundingClientRect().right),getComputedStyle(title).paddingInlineStart,getComputedStyle(toggle).borderWidth,toggle.getBoundingClientRect().right<=header.clientWidth,project.scrollWidth>project.clientWidth,title.scrollWidth>title.clientWidth]})()'),[12,'12px','0px',true,true,true]);
  assert.equal(await js('document.querySelectorAll("#project-activity header button").length'),1);
  await js('(()=>{const header=document.querySelector("#project-activity header");header.tabIndex=-1;header.focus()})()');
  for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Tab'});
  await wait();
  assert.deepEqual(await js('[document.activeElement.getAttribute("aria-label"),getComputedStyle(document.activeElement).outlineWidth]'),['展开工作区','1px']);
  const stop='document.querySelector("#project-activity button[aria-label=停止生成]")';
  assert.deepEqual(await js('(()=>{const b='+stop+',s=getComputedStyle(b); return [s.backgroundColor,s.color,s.borderRadius,b.offsetWidth,b.offsetHeight]})()'),['rgb(96, 96, 96)','rgb(255, 255, 255)','50%',36,36]);
  assert.equal(await js(stop+'.querySelector("rect").getBoundingClientRect().width'),9);
  await js(stop+'.focus()');
  assert.equal(await js('document.activeElement === '+stop),true);
  for(const type of ['keyDown','char','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Enter'});
  await wait();
  assert.equal(await js(stop),null);
  assert.equal(await js(wave),null);
  await js('window.showPin()');await wait();
  const pin='document.querySelector("#project-activity input[type=checkbox]")';
  await js(pin+'.click()');await wait();
  assert.ok(await js('document.querySelector("#project-activity").innerText.includes("文档会持续附带")'));
  await js(pin+'.click()');await wait();
}
assert.deepEqual(errors,[]);console.log('Composer UI checks passed: project and knowledge tabs, selection, loading and retry, interrupted replies, draft preservation, keyboard and theme checks.');console.log(${JSON.stringify(output)});app.exit(0);}catch(e){console.error(e);app.exit(1)}});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [electronFile], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve); });
  if (code !== 0) throw new Error(`UI verification failed: ${code}`);
} finally { await server.close(); for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file); }
