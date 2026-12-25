import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const root = process.cwd();
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-task-workspace-ui-'));
const fixture = path.join(root, 'scripts', `.task-workspace-${process.pid}.tsx`);
const html = path.join(root, `.task-workspace-${process.pid}.html`);
const electronFile = path.join(output, 'capture.cjs');
const task = { id: 'fixture', title: '整理公开政策资料，生成一份有来源的参考报告', prompt: '整理公开政策资料，区分适用范围，注明原文来源与未核实事项。', status: 'blocked', createdAt: Date.now(), updatedAt: Date.now(), steps: [{ id: 'plan', type: 'plan', label: '执行计划', timestamp: Date.now(), content: '1. 明确适用范围\n2. 获取原文资料\n3. 核对依据与差异\n4. 整理报告并验收' }], result: '## 已完成的资料整理\n\n已取得原始资料，仍需核对适用日期。\n\n| 项目 | 状态 |\n| --- | --- |\n| 来源采集 | 已完成 |\n| 日期核对 | 待确认 |', outputFiles: [], evidence: [{ url: 'https://example.org/source', title: '政策原文与适用说明', host: 'example.org', excerpt: '这是一份用于界面测试的来源记录，用于检查长文本、来源链接与抓取时间是否正常展示。', fetchedAt: Date.now(), authority: 'unclassified', publicationDate: null }], evidenceIssues: ['需要补充适用日期的原文依据'], workflow: { version: 2, phase: 'checking', calls: 8, searches: 3, round: 4, recoverable: true, updatedAt: Date.now(), failure: { phase: 'checking', code: 'EVIDENCE_INSUFFICIENT', message: '尚缺部分适用条件的证据，已有资料和草稿已保存。', recoverable: true } } };
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`);
fs.writeFileSync(fixture, `
  import './check-primary-buttons.mjs';
  import React from 'react'; import {createRoot} from 'react-dom/client'; import {useApprovals} from '../src/renderer/src/components/ApprovalInbox'; import TaskPanel from './..//src/renderer/src/components/TaskPanel'; import Dialog from './..//src/renderer/src/components/AppDialogProvider'; import './..//src/renderer/src/styles/global.css';
const task=${JSON.stringify(task)};
const completed={...task,id:'done',status:'completed',title:'整理最近三个月各家手机厂商发布的新手机、主要参数和图片，并生成演示文稿',outputFiles:['report.pdf'],evidenceIssues:[],evidence:[]};
let updateTask;
const start=Date.now()-27000;
window.showHistory=()=>updateTask({...task, title:'计算 17 + 25',prompt:'计算 17 + 25',workflow:undefined,status:'completed', result:'42', evidenceIssues:[], evidence:[], verification:undefined,
  attempts:[{firstStep:1,startedAt:start+10000,endedAt:start+13000,resumed:false},{firstStep:2,startedAt:start+20000,endedAt:start+27000,resumed:true}],
  steps:[{...task.steps[0],timestamp:start+2000},
    {id:'error',type:'error',timestamp:start+12000,label:'任务执行失败',content:'HTTP 429'},
    {id:'detail',type:'thinking',timestamp:start+24000,label:'核对中',content:'过程详情'},
    {id:'answer',type:'output',timestamp:start+26000,label:'任务成果',content:'42'}]});
window.resultView=(answerView,result)=>updateTask({...completed,answerView,result,outputFiles:[]});
window.reruns=[];
window.updateEdit=(prompt,run)=>updateTask({...completed,...(run?{status:'pending',prompt}:{draftPrompt:prompt})});
window.finishRerun=()=>updateTask(completed);
window.showSlides=()=>{
  window.electronAPI.previewDeck=async()=>({
    count:12,ratio:'16:9',theme:{background:'#0a1025'},page:{title:'你好，未来'},warnings:[],
    boxes:[{text:'你好，未来',x:50,y:140,w:800,h:100,color:'#fff',size:48,bold:true}]
  });
  updateTask({...completed,title:'制作演示文稿《你好，未来》',outputFiles:['你好，未来.pptx'],result:'',evidenceIssues:['未开启配图服务']});
};
window.limited=()=>updateTask({...completed,scheduleId:'daily',evidenceIssues:['缺少资料'],verification:{passed:true,checks:[{ok:true,message:'已生成文本结果'}]}});
window.literal=()=>updateTask({...completed,prompt:'一行标题示例，下一行原样输出 TASK_MODE:research',result:'示例\\nTASK_MODE:research'});
window.electronAPI={automation:{
  list:async()=>window.plans??[],
  change:async({plan})=>{
    if(window.failPlan)throw Error('计划保存失败')
    return window.plans=[{...plan,id:'plan',enabled:true,next:Date.now()+60000}]
  }
},task:{list:async()=>[task,completed],onUpdate:fn=>{updateTask=fn;window.finishTask=()=>fn({...task,status:'completed'});return ()=>{}},create:async()=>task.id,resume:async()=>true,rerun:async id=>{
  window.reruns.push(id);
  if(window.rejectRerun)return false;
  updateTask({...completed,status:'pending',outputFiles:[],steps:[],result:''});
  return true;
},delete:async()=>true,submitInput:async()=>true},openPath:async file=>{window.openedFile=file}};
window.electronAPI.onToolApprovalRequest=fn=>{window.ask=fn;return ()=>{}};
window.electronAPI.onToolApprovalCancelled=fn=>{window.cancelApproval=fn;return ()=>{}};
window.electronAPI.replayApprovals=async id=>{
  if(id!=='task:done' || !window.pending)return false;
  window.ask(window.pending);
  window.ask(window.pending);
  return true
};
window.answers=[];
window.electronAPI.respondToolApproval=async(...args)=>{
  if(window.fail){window.fail=false;throw Error('offline')}
  window.answers.push(args)
};
window.waitForApproval=()=>updateTask({...completed,status:'waiting_for_approval'});
function Fixture(){const approvals=useApprovals(null);return <TaskPanel source={{modelConfig:{agent:{provider:'ollama',model:'local-test'},onlineProfiles:[{id:'cloud',name:'测试服务',provider:'OpenAI',models:['test-model'],baseUrl:''}]},localModels:['local-test']}} approvals={approvals}/>}
document.body.style.margin='0';document.body.style.height='100vh';document.getElementById('root').style.cssText='height:100vh;display:flex;'; createRoot(document.getElementById('root')).render(<Dialog><Fixture/></Dialog>);`);
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`;
  fs.writeFileSync(electronFile, `const {app,BrowserWindow}=require('electron'); const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',path.join(${JSON.stringify(output)},'profile'));app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1120,height:840,webPreferences:{sandbox:true,backgroundThrottling:false}});const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});try{await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await win.webContents.executeJavaScript('Boolean(document.querySelector("nav"))'))break;await new Promise(r=>setTimeout(r,50));}const click=async text=>{await win.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+')?.click()');await new Promise(r=>setTimeout(r,80));};assert.ok(await win.webContents.executeJavaScript('!!document.querySelector("button[aria-label=从断点继续] svg")'));assert.equal(await win.webContents.executeJavaScript('Boolean(document.querySelector("textarea"))'),false);fs.writeFileSync(path.join(${JSON.stringify(output)},'overview.png'),(await win.webContents.capturePage()).toPNG());await click('执行记录');await win.webContents.capturePage();await new Promise(r=>setTimeout(r,100));assert.ok(await win.webContents.executeJavaScript('Boolean(document.querySelector("details svg"))'));fs.writeFileSync(path.join(${JSON.stringify(output)},'activity.png'),(await win.webContents.capturePage()).toPNG());await click('草稿与成果');assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("尚未完成验收")'));await win.webContents.executeJavaScript('document.querySelector("main details summary").click()');assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("政策原文与适用说明")'));
  await click('已完成');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("report.pdf")'));
  await win.webContents.executeJavaScript('document.querySelector("main [aria-label=生成文件] button").click()');
  assert.equal(await win.webContents.executeJavaScript('window.openedFile'),'report.pdf');
  await click('任务详情');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("任务目标")'));
  await click('任务结果');
  const js=async code=>{
    try{return await win.webContents.executeJavaScript(code)}
    catch(error){throw new Error('Renderer check failed: '+code,{cause:error})}
  };
  const settle=()=>new Promise(resolve=>setTimeout(resolve,100));
  const resize = async (width, height) => {
    win.setContentSize(width, height);
    for (let attempt = 0; attempt < 20; attempt++) {
      await settle();
      if (await js('innerWidth === '+width+' && innerHeight === '+height)) return;
    }
    throw new Error('Task viewport did not resize to '+width+'x'+height);
  };
  const rowBadge = 'button[aria-current] > [data-state]';
  const badgeColor = selector => js('getComputedStyle(document.querySelector('+JSON.stringify(selector)+')).backgroundColor');
  const completedColor = await badgeColor(rowBadge);
  assert.ok(await js('document.querySelector("button[aria-current] > [aria-label=普通任务]") !== null'));
  await js('window.limited()'); await settle();
  assert.ok(await js('document.querySelector("button[aria-current] > [aria-label=定时任务]") !== null'));
  assert.notEqual(await badgeColor(rowBadge),completedColor);
  assert.equal(await badgeColor(rowBadge),await badgeColor('main header [data-state=partial]'));
  assert.ok(await js('document.querySelector("main header").innerText.includes("部分完成")'));
  assert.equal(await js('document.querySelector("main header").innerText.includes("有限交付")'),false);
  assert.equal(await js('document.querySelector("main header").innerText.includes("已完成")'),false);
  assert.ok(await js('document.querySelector("main").innerText.includes("尚未通过")'));
  await js('window.showSlides()'); await settle();
  assert.ok(await js('document.querySelector("button[aria-current] > [aria-label=演示文稿任务]") !== null'));
  assert.equal(await js('document.querySelectorAll("[aria-label=演示文稿] button svg").length'),3);
  await win.webContents.capturePage();
  await settle();
  fs.writeFileSync(path.join(${JSON.stringify(output)},'slides.png'),(await win.webContents.capturePage()).toPNG());
  await js('window.literal()'); await settle();
  assert.equal(await js('document.querySelector("[aria-label=任务正文]").innerText'),'示例\\nTASK_MODE:research');
  await js('window.finishRerun()'); await settle();
  await resize(1500, 600);
  assert.ok(await js('document.querySelector("[aria-label=任务正文]").clientWidth >= 850'));
  assert.ok(await js('document.querySelector("aside button[aria-current=true] strong").clientHeight > 28'));
  const headerButton='main header button[aria-label=重新执行]';
  const selector=JSON.stringify(headerButton);
  assert.equal(await js('document.querySelector('+selector+').textContent.trim()'),'重新执行');
  assert.equal(await js('Array.from(document.querySelectorAll("main button")).filter(button=>button.getAttribute("aria-label")==="重新执行").length'),1);
  for(const theme of ['light','dark']){
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    for(const width of [1000,500]){
      await resize(width,600);
      if (theme === 'dark') {
        await win.webContents.capturePage();
        await js('Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))).then(()=>true)');
        const surfaces = await js('(()=>{const list=document.querySelector("aside");return [list.parentElement,list,document.querySelector('+JSON.stringify(rowBadge)+').parentElement].map(el=>getComputedStyle(el).backgroundColor)})()');
        assert.equal(new Set(surfaces).size, 3, 'Distinct detail, list and current task backgrounds');
        fs.writeFileSync(path.join(${JSON.stringify(output)},'tasks-dark-'+width+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      assert.deepEqual(await js('window.primaryButtonIssues("新建", "重新执行")'), []);
      const viewport=await js('(()=>{const button=document.querySelector('+selector+');const rect=button.getBoundingClientRect();return [innerWidth,innerHeight,rect.width>0 && rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight && button===document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest("button")];})()');
      assert.deepEqual(viewport,[width,600,true],theme+' theme rerun button is visible');
      const badge = await js('(()=>{const el=document.querySelector('+JSON.stringify(rowBadge)+');return [el.textContent,el.offsetHeight>=22,el.scrollWidth<=el.clientWidth,el.getBoundingClientRect().right<=el.parentElement.querySelector("time").getBoundingClientRect().left]})()');
      assert.deepEqual(badge,['已完成',true,true,true],theme+' task badge at '+width);
    }
  }
  fs.writeFileSync(path.join(${JSON.stringify(output)},'rerun-narrow-dark.png'),(await win.webContents.capturePage()).toPNG());
  win.setContentSize(1000,600);
  await js('document.documentElement.dataset.theme="light";document.querySelector("aside button[aria-current=true]").focus()');
  win.webContents.debugger.attach('1.3');
  const press=async (key,code)=>{
    for(const type of ['keyDown','keyUp'])await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code,text:key==='Enter' && type==='keyDown'?'\\r':undefined});
    await settle();
  };
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  for (const theme of ['light','dark']) {
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    await js('document.querySelector("aside button[aria-label=新建]").focus()');
    await press('ArrowDown',40);
    await win.webContents.capturePage();
    await settle();
    assert.equal(await js('document.activeElement.textContent.trim()'),'新建任务');
    await press('Escape',27);
    assert.ok(await js('document.activeElement.matches("button[aria-label=新建][aria-expanded=false]:focus-visible")'));
    assert.equal(await js('getComputedStyle(document.activeElement).outlineStyle'),'solid');
    await js('document.querySelector("[aria-label=更多任务操作]").click()');
    await win.webContents.capturePage();
    await settle();
    const edit = 'document.querySelector("[role=menu] [role=menuitem]")';
    const point = await js('(() => {const r='+edit+'.getBoundingClientRect(); return {x:Math.round(r.left+60),y:Math.round(r.top+r.height/2)}})()');
    const hoverColor = async (coords) => {
      await win.webContents.capturePage();
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...coords});
      await settle();
      await js(edit+'.getAnimations().forEach(animation=>animation.finish())');
      return js('getComputedStyle('+edit+').backgroundColor');
    };
    assert.equal(await hoverColor({x:1,y:1}),'rgba(0, 0, 0, 0)');
    assert.notEqual(await hoverColor(point),'rgba(0, 0, 0, 0)');
    assert.ok(await js(edit+'.matches("button:hover")'));
    await settle();
    fs.writeFileSync(path.join(${JSON.stringify(output)},'menu-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
    await press('Escape',27);
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'更多任务操作');
  }
  await js('document.querySelector("aside button[aria-current=true]").focus()');
  await js('window.ask({conversationId:"task:fixture",requestId:"other",toolName:"other"})');
  await settle();
  assert.equal(await js('document.body.innerText.includes("核对操作")'),false);
  for(const theme of ['light','dark']){
    win.setContentSize(theme==='light'?1000:500,600);
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    await js('window.waitForApproval();window.fail=true;window.pending={conversationId:"task:done",requestId:"review",toolName:"write",preview:"检查任务文件",source:{title:"生成演示文稿",runId:"run"}}');
    await settle();
    await click('重新获取审批');
    await settle();
    assert.ok(await js('document.querySelector("main header").innerText.includes("待审批")'));
    assert.equal(await js('!!document.querySelector("dialog[open]")'),false);
    await js('document.querySelector("aside button[aria-current=true]").focus()');
    await press('Tab',9);
    assert.equal(await js('document.activeElement.innerText'),'核对操作');
    await press('Enter',13);
    assert.ok(await js('document.querySelector("dialog[open]").innerText.includes("检查任务文件")'));
    assert.equal(await js('document.activeElement.innerText'),'取消');
    await press('Escape',27);
    assert.ok(await js('document.querySelector("main header").innerText.includes("审批提交失败")'));
    assert.equal(await js('document.activeElement.innerText'),'重新核对');
    await press('Enter',13);
    await js('document.querySelector("dialog footer button:last-child").click()');
    await settle();
    assert.deepEqual(await js('window.answers.splice(0)'),[['review',true,'task:done','run']]);
    assert.equal(await js('document.body.innerText.includes("核对操作")'),false);
  }
  await js('window.cancelApproval("other");window.finishRerun();document.documentElement.dataset.theme="light"');
  win.setContentSize(1000,600);
  await settle();
  await js('document.querySelector("aside button[aria-current=true]").focus()');
  await js('window.resultView("interactive",'+JSON.stringify('root = Stack([TextContent("任务交互示例")])')+')')
  await settle()
  await js('document.querySelector("[aria-label=任务正文] button").focus()')
  await press('Enter',13)
  assert.equal(await js('document.activeElement.textContent.trim()'),'关闭')
  await press('Escape',27)
  assert.equal(await js('!!document.querySelector("dialog")'),false)
  assert.equal(await js('document.activeElement.textContent.includes("在工作区打开")'),true)
  await js('window.resultView("bar",'+JSON.stringify('|年度|数量|\\n|---|---|\\n|甲|2|\\n|乙|3|')+')')
  await settle()
  assert.equal(await js('document.querySelector("[aria-label=任务正文]").textContent.includes("查看数据")'),true)
  await js('window.finishRerun()')
  await settle()
  await js('document.querySelector("aside button[aria-current=true]").focus()')
  await press('Tab',9);
  assert.deepEqual(await js('[document.activeElement.matches('+selector+'),document.activeElement.matches(":focus-visible"),getComputedStyle(document.activeElement).outlineStyle,getComputedStyle(document.activeElement).boxShadow]'),[true,true,'solid','none']);
  await press('Enter',13);
  assert.equal(await js('document.querySelector("dialog")?.open && document.activeElement.textContent.trim()'),'取消');
  await press('Tab',9);
  assert.equal(await js('document.activeElement.textContent.trim()'),'重新执行');
  await press('Escape',27);
  assert.equal(await js('Boolean(document.querySelector("dialog"))'),false);
  assert.equal(await js('document.activeElement.matches('+selector+')'),true);
  assert.deepEqual(await js('window.reruns'),[]);
  win.webContents.debugger.detach();
  const confirmRerun=async()=>{
    await js('document.querySelector('+selector+').click()');
    await settle();
    await js('document.querySelector("dialog footer button:last-child").click()');
    await settle();
  };
  await js('window.rejectRerun=true');
  await confirmRerun();
  assert.ok(await js('document.querySelector("main [role=alert]").innerText.includes("当前状态无法执行")'));
  assert.ok(await js('document.querySelector('+selector+').matches(":enabled")'));
  await js('window.rejectRerun=false');
  await confirmRerun();
  assert.deepEqual(await js('window.reruns'),['done','done']);
  assert.equal(await js('Boolean(document.querySelector('+selector+'))'),false);
  assert.ok(await js('document.querySelector("main header").innerText.includes("等待开始")'));
  await js('window.finishRerun()');
  win.setContentSize(1120,840);
  await click('需处理');
  await win.webContents.executeJavaScript('window.finishTask()');
  await new Promise(r=>setTimeout(r,100));
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main h1").innerText.includes("整理公开政策资料")'));
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("aside button[aria-pressed=true]").innerText'),'全部');
  await win.webContents.executeJavaScript('document.querySelector("input[aria-label=搜索任务]").focus()');
  await win.webContents.insertText('不存在的标题');
  await new Promise(r=>setTimeout(r,100));
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("aside").innerText.includes("没有匹配")'));
  assert.ok(await js('document.querySelector("main").innerText.includes("没有匹配") && !document.querySelector("main h1")'));
  await win.webContents.executeJavaScript('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
  await new Promise(r=>setTimeout(r,100));
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("input[aria-label=搜索任务]").value'), '');
  await js('window.showHistory()');
  await settle();
  assert.equal(await js('document.querySelector("article").innerText.trim()'),'42');
  assert.ok(await js('document.querySelector("header").innerText.includes("本次耗时 7 秒")'));
  await click('执行记录');
  const timeline='section[aria-label=执行时间线]';
  assert.ok(await js('document.querySelector("'+timeline+'").innerText.includes("未记录运行边界")'));
  assert.deepEqual(await js('Array.from(document.querySelectorAll("'+timeline+' > details"),d=>[d.open,d.textContent.includes("HTTP 429"),!!d.querySelector("[data-kind=output]")])'),[[true,false,true],[false,true,false]]);
  await click('只看关键事件');
  assert.equal(await js('document.querySelector("[data-kind=thinking]")'),null);
  assert.ok(await js('!!document.querySelector("[data-kind=error]")'));
  await click('只看关键事件');
  assert.ok(await js('!!document.querySelector("[data-kind=thinking]")'));
  await js('document.querySelector("'+timeline+' > details:nth-of-type(2) summary").click();document.querySelector("[data-kind=error] summary").click()');
  await settle();
  assert.ok(await js('document.querySelector("main").innerText.includes("HTTP 429")'));
  await win.webContents.capturePage();
  await settle();
  fs.writeFileSync(path.join(${JSON.stringify(output)},'history.png'),(await win.webContents.capturePage()).toPNG());
  win.setContentSize(500,600);
  await js('document.documentElement.dataset.theme="dark"');
  await settle();
  await settle();
  await win.webContents.capturePage();
  await settle();
  fs.writeFileSync(path.join(${JSON.stringify(output)},'history-narrow-dark.png'),(await win.webContents.capturePage()).toPNG());
  assert.deepEqual(await js('Array.from(document.querySelectorAll("main,main section,main details")).filter(el=>el.scrollWidth>el.clientWidth).map(el=>[el.className,el.scrollWidth,el.clientWidth])'),[]);
  win.setContentSize(1120,840);
  await js('document.documentElement.dataset.theme="light"');
  await click('进行中');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("查看全部任务")'));
  await click('新建');await click('新建任务');await win.webContents.capturePage();await new Promise(r=>setTimeout(r,150));assert.equal(await win.webContents.executeJavaScript('document.activeElement.id'),'task-goal');fs.writeFileSync(path.join(${JSON.stringify(output)},'create.png'),(await win.webContents.capturePage()).toPNG());assert.equal(await win.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth'),false);win.setSize(720,900);await new Promise(r=>setTimeout(r,150));assert.equal(await win.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth'),false);fs.writeFileSync(path.join(${JSON.stringify(output)},'narrow.png'),(await win.webContents.capturePage()).toPNG());
  const formatText='document.querySelector("#task-delivery-format").textContent.trim()';
  assert.equal(await js('document.querySelectorAll("form textarea").length'),1);
  await js('document.documentElement.style.setProperty("--ui-color-body", "#000000")');
  assert.deepEqual(await js('(()=>{const s=getComputedStyle(document.querySelector("#task-goal"));return [s.color,s.fontSize,s.fontWeight]})()'),['rgb(0, 0, 0)','14px','450']);
  await js('document.documentElement.style.removeProperty("--ui-color-body")');
  assert.equal(await js(formatText),'自动');
  for(const theme of ['light','dark']){
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    for(const width of [1000,500]){
      win.setContentSize(width,600);
      await settle();
      assert.ok(await js('["#task-model","#task-delivery-format","form button[type=submit]"].every(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight})'),theme+' creation controls at '+width);
    }
  }
  win.webContents.debugger.attach('1.3');
  await js('window.electronAPI.task.create=async (request,agent,source,conversation,model)=>{window.createdModel=model;window.createdRequest=request;return "fixture"};document.querySelector("#task-goal").focus()');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'比较方案，限三个月内的资料'});
  await press('Tab',9);
  assert.equal(await js('document.activeElement.id'),'task-model');
  assert.ok(await js('document.activeElement.innerText.includes("跟随全局模型")'));
  await press('Enter',13);
  assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索模型');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'test-model'});
  await press('ArrowDown',40);await press('Enter',13);
  assert.ok(await js('document.activeElement.innerText.includes("test-model")'));
  await press('Tab',9);
  assert.equal(await js('document.activeElement.id'),'task-delivery-format');
  await press('Enter',13);
  await press('Escape',27);
  assert.equal(await js('document.activeElement.id'),'task-delivery-format');
  await press('Tab',9);
  assert.equal(await js('document.activeElement.type'),'submit');
  await press('Enter',13);
  assert.deepEqual(await js('window.createdModel'),{provider:'openai-compatible',profileId:'cloud',model:'test-model'});
  assert.equal(await js('window.createdRequest'),'比较方案，限三个月内的资料');
  await click('新建');await click('新建任务');
  await win.webContents.capturePage();
  await settle();
  assert.equal(await js('document.activeElement.id'),'task-goal');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'整理资料'});
  await press('Tab',9);
  assert.ok(await js('document.activeElement.innerText.includes("跟随全局模型")'));
  await press('Tab',9);
  await press('Enter',13);
  assert.equal(await js('document.activeElement.textContent.trim()'),'自动');
  await press('ArrowDown',40);
  assert.equal(await js('document.activeElement.textContent.trim()'),'PDF');
  await press('Enter',13);
  assert.equal(await js(formatText),'PDF');
  await click('开始任务');
  assert.equal(await js('window.createdRequest'),'整理资料\\n\\n请生成 PDF 文件。');
  await click('新建');await click('新建任务');
  assert.equal(await js(formatText),'自动');
  await js('window.finishRerun();window.electronAPI.task.edit=async(id,prompt,run)=>{if(window.rejectEdit)throw Error("保存失败");window.edited={id,prompt,run};window.updateEdit(prompt,run);return true};void 0');
  await click('已完成');
  const openEditor=async()=>{
    await js('document.querySelector("[aria-label=更多任务操作]").click()');
    await settle();
    await click('编辑任务');
    assert.equal(await js('document.activeElement.id'),'edit-task-goal',await js('document.activeElement.outerHTML.slice(0,180)')+errors.join(';'));
  };
  for (const [width,theme] of [[1000,'light'],[500,'dark']]){
    await resize(width,600);
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    await openEditor();
    assert.equal(await js('document.querySelector("#edit-task-goal").value'),${JSON.stringify(task.prompt)});
    assert.ok(await js('document.querySelector("dialog footer").getBoundingClientRect().bottom<=innerHeight && document.querySelector("dialog").scrollWidth<=innerWidth'));
    await press('Tab',9);
    assert.equal(await js('document.activeElement.id'),'edit-task-format');
    await press('Enter',13);
    await press('ArrowDown',40);
    await press('Escape',27);
    await press('Tab',9);
    assert.equal(await js('document.activeElement.id'),'edit-task-model');
    await press('Enter',13);
    assert.ok(await js('document.querySelector("dialog [role=option]").getBoundingClientRect().height>0'));
    await press('Escape',27);
    assert.equal(await js('document.activeElement.id'),'edit-task-model');
    assert.ok(await js('!!document.querySelector("dialog:modal")'));
    await press('Escape',27);
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'更多任务操作');
  }
  await openEditor();
  await js('document.querySelector("#edit-task-goal").select()');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'新版任务'.repeat(100)});
  await press('Tab',9);await press('Enter',13);await press('ArrowDown',40);await press('Enter',13);
  await js('window.rejectEdit=true');
  await click('保存修改');
  assert.ok(await js('document.querySelector("dialog [role=alert]").innerText.includes("保存失败")'));
  assert.equal(await js('document.querySelector("#edit-task-goal").value'),'新版任务'.repeat(100));
  await js('window.rejectEdit=false');
  await click('保存修改');
  assert.deepEqual(await js('window.edited'),{id:'done',prompt:'新版任务'.repeat(100)+String.fromCharCode(10,10)+'请生成 PDF 文件。',run:false});
  assert.ok(await js('document.querySelector("main header").innerText.includes("待执行")'));
  await click('上次结果');
  assert.ok(await js('document.querySelector("main").innerText.includes("report.pdf")'));
  await openEditor();
  assert.equal(await js('document.querySelector("#edit-task-format").textContent.trim()'),'PDF');
  await press('Escape',27);
  await click('开始执行');
  assert.equal(await js('window.reruns.at(-1)'),'done');
  await js('window.finishRerun()');await settle();
  await openEditor();
  await js('document.querySelector("dialog input[type=checkbox]").click()');await settle();
  await click('保存并执行');
  assert.ok(await js('window.edited.run && !document.querySelector("dialog") && !document.querySelector("main header [data-state=draft]")'));
  await click('新建');await click('新建计划');
  assert.ok(await js('document.querySelector("#plan-model").innerText.includes("local-test") && !document.querySelector("#plan-model").innerText.includes("跟随全局模型")'));
  await js('document.querySelector("[aria-label=计划名称]").focus()');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'每日摘要'});
  await js('document.querySelector("main textarea").focus()');
  await win.webContents.debugger.sendCommand('Input.insertText',{text:'汇总本地资料'});
  const choosePlanModel=async text=>{
    await js('document.querySelector("#plan-model").click()');await settle();
    await js('Array.from(document.querySelectorAll("[role=option]")).find(b=>b.innerText.includes('+JSON.stringify(text)+')).click()');await settle();
  };
  await choosePlanModel('test-model');
  await js('window.failPlan=true');
  await click('创建并启用');
  assert.ok(await js('document.querySelector("main [role=alert]").innerText.includes("计划保存失败") && document.querySelector("#plan-model").innerText.includes("test-model")'));
  await js('window.failPlan=false');
  await click('创建并启用');
  assert.deepEqual(await js('window.plans[0].modelSelection'),{provider:'openai-compatible',model:'test-model',profileId:'cloud'});
  await js('document.querySelector("#schedule-edit").click()');await settle();
  assert.ok(await js('document.querySelector("#plan-model").innerText.includes("test-model")'));
  await choosePlanModel('跟随全局模型');
  assert.ok(await js('document.querySelector("#plan-model").innerText.includes("跟随全局模型")'));
  await click('保存修改');
  assert.equal(await js('window.plans[0].modelSelection'),undefined);
  win.webContents.debugger.detach();
  assert.deepEqual(errors,[]);console.log('Task workspace UI checks passed: results, file opening, filters, live completion, recovery action, draft, sources, creation, narrow layout.');console.log(${JSON.stringify(output)});app.exit(0);}catch(e){console.error(e);app.exit(1)}});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [electronFile], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve); });
  if (code !== 0) throw new Error(`UI verification failed: ${code}`);
} finally { await server.close(); for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file); }
