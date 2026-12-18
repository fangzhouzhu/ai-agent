import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const root = process.cwd();
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-task-workspace-ui-'));
const fixture = path.join(root, 'scripts', `.task-workspace-${process.pid}.tsx`);
const html = path.join(root, `.task-workspace-${process.pid}.html`);
const electronFile = path.join(output, 'capture.cjs');
const task = { id: 'fixture', title: '整理公开政策资料，生成一份有来源的参考报告', prompt: '整理公开政策资料，区分适用范围，注明原文来源与未核实事项。', status: 'blocked', createdAt: Date.now(), updatedAt: Date.now(), steps: [{ id: 'plan', type: 'plan', label: '执行计划', timestamp: Date.now(), content: '1. 明确适用范围\n2. 获取原文资料\n3. 核对依据与差异\n4. 整理报告并验收' }], result: '## 已完成的资料整理\n\n已取得原始资料，仍需核对适用日期。\n\n| 项目 | 状态 |\n| --- | --- |\n| 来源采集 | 已完成 |\n| 日期核对 | 待确认 |', outputFiles: [], evidence: [{ url: 'https://example.org/source', title: '政策原文与适用说明', host: 'example.org', excerpt: '这是一份用于界面测试的来源记录，用于检查长文本、来源链接与抓取时间是否正常展示。', fetchedAt: Date.now(), authority: 'unclassified', publicationDate: null }], evidenceIssues: ['需要补充适用日期的原文依据'], workflow: { version: 2, phase: 'checking', calls: 8, searches: 3, round: 4, recoverable: true, updatedAt: Date.now(), failure: { phase: 'checking', code: 'EVIDENCE_INSUFFICIENT', message: '尚缺部分适用条件的证据，已有资料和草稿已保存。', recoverable: true } } };
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`);
fs.writeFileSync(fixture, `import React from 'react'; import {createRoot} from 'react-dom/client'; import TaskPanel from './..//src/renderer/src/components/TaskPanel'; import Dialog from './..//src/renderer/src/components/AppDialogProvider'; import './..//src/renderer/src/styles/global.css';
const task=${JSON.stringify(task)};
const completed={...task,id:'done',status:'completed',title:'整理最近三个月各家手机厂商发布的新手机、主要参数和图片，并生成演示文稿',outputFiles:['report.pdf'],evidenceIssues:[],evidence:[]};
let updateTask;
window.reruns=[];
window.finishRerun=()=>updateTask(completed);
window.electronAPI={task:{list:async()=>[task,completed],onUpdate:fn=>{updateTask=fn;window.finishTask=()=>fn({...task,status:'completed'});return ()=>{}},create:async()=>task.id,resume:async()=>true,rerun:async id=>{
  window.reruns.push(id);
  if(window.rejectRerun)return false;
  updateTask({...completed,status:'pending',outputFiles:[],steps:[],result:''});
  return true;
},delete:async()=>true,submitInput:async()=>true},openPath:async file=>{window.openedFile=file}};
document.body.style.margin='0';document.body.style.height='100vh';document.getElementById('root').style.cssText='height:100vh;display:flex;'; createRoot(document.getElementById('root')).render(<Dialog><TaskPanel/></Dialog>);`);
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`;
  fs.writeFileSync(electronFile, `const {app,BrowserWindow}=require('electron'); const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',path.join(${JSON.stringify(output)},'profile'));app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1120,height:840,webPreferences:{sandbox:true,backgroundThrottling:false}});const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});try{await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await win.webContents.executeJavaScript('Boolean(document.querySelector("nav"))'))break;await new Promise(r=>setTimeout(r,50));}const click=async text=>{await win.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+')?.click()');await new Promise(r=>setTimeout(r,80));};assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("从断点继续")'));assert.equal(await win.webContents.executeJavaScript('Boolean(document.querySelector("textarea"))'),false);fs.writeFileSync(path.join(${JSON.stringify(output)},'overview.png'),(await win.webContents.capturePage()).toPNG());await click('执行记录');await win.webContents.capturePage();await new Promise(r=>setTimeout(r,100));assert.ok(await win.webContents.executeJavaScript('Boolean(document.querySelector("details svg"))'));fs.writeFileSync(path.join(${JSON.stringify(output)},'activity.png'),(await win.webContents.capturePage()).toPNG());await click('草稿与成果');assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("尚未完成验收")'));await click('资料 1');assert.ok(await win.webContents.executeJavaScript('document.body.textContent.includes("政策原文与适用说明")'));
  await click('完成');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("report.pdf")'));
  await win.webContents.executeJavaScript('document.querySelector("main button[title]").click()');
  assert.equal(await win.webContents.executeJavaScript('window.openedFile'),'report.pdf');
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("main details").open'),false);
  await win.webContents.executeJavaScript('document.querySelector("main summary").click()');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("删除记录")'));
  const js=async code=>{
    try{return await win.webContents.executeJavaScript(code)}
    catch(error){throw new Error('Renderer check failed: '+code,{cause:error})}
  };
  const settle=()=>new Promise(resolve=>setTimeout(resolve,100));
  const headerButton='main header button.ui-btn-primary';
  const selector=JSON.stringify(headerButton);
  assert.equal(await js('document.querySelector('+selector+').textContent.trim()'),'重新执行');
  assert.equal(await js('Array.from(document.querySelectorAll("main button")).filter(button=>button.textContent.trim()==="重新执行").length'),1);
  for(const theme of ['light','dark']){
    await js('document.documentElement.dataset.theme='+JSON.stringify(theme));
    for(const width of [1000,500]){
      win.setContentSize(width,600);
      await settle();
      const viewport=await js('(()=>{const button=document.querySelector('+selector+');const rect=button.getBoundingClientRect();return [innerWidth,innerHeight,rect.width>0 && rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight && button===document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest("button")];})()');
      assert.deepEqual(viewport,[width,600,true],theme+' theme rerun button is visible');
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
  await win.webContents.executeJavaScript('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
  await new Promise(r=>setTimeout(r,100));
  assert.equal(await win.webContents.executeJavaScript('document.querySelector("input[aria-label=搜索任务]").value'), '');
  await click('进行中');
  assert.ok(await win.webContents.executeJavaScript('document.querySelector("main").innerText.includes("查看全部任务")'));
  await win.webContents.executeJavaScript('document.querySelector("button[aria-label=新建任务]").click()');await win.webContents.capturePage();await new Promise(r=>setTimeout(r,150));assert.equal(await win.webContents.executeJavaScript('document.activeElement.id'),'task-goal');fs.writeFileSync(path.join(${JSON.stringify(output)},'create.png'),(await win.webContents.capturePage()).toPNG());assert.equal(await win.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth'),false);win.setSize(720,900);await new Promise(r=>setTimeout(r,150));assert.equal(await win.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth'),false);fs.writeFileSync(path.join(${JSON.stringify(output)},'narrow.png'),(await win.webContents.capturePage()).toPNG());assert.deepEqual(errors,[]);console.log('Task workspace UI checks passed: results, file opening, filters, live completion, recovery action, draft, sources, creation, narrow layout.');console.log(${JSON.stringify(output)});app.exit(0);}catch(e){console.error(e);app.exit(1)}});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [electronFile], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve); });
  if (code !== 0) throw new Error(`UI verification failed: ${code}`);
} finally { await server.close(); for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file); }
