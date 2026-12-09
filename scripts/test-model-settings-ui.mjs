import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-model-settings-ui-'))
const fixture = path.join(root, 'scripts', `.model-settings-${process.pid}.tsx`)
const html = path.join(root, `.model-settings-${process.pid}.html`)
const runner = path.join(output, 'check.cjs')
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
fs.writeFileSync(fixture, `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import ModelSettings from '../src/renderer/src/components/ModelSettings';import '../src/renderer/src/styles/global.css';
const route={provider:'openai-compatible',model:'model-0'};const online={name:'测试连接',provider:'OpenAI',baseUrl:'https://example.com/v1',apiKey:'fixture-key'};const initial={chat:route,agent:route,rag:route,online,activeOnlineProfileId:'fixture',onlineProfiles:[{...online,id:'fixture',chatModel:'model-0',createdAt:0,updatedAt:0}]};
window.electronAPI={listModels:async()=>{if(window.failRefresh)throw Error('offline');return ['qwen:8b','embed:test']}};
function Fixture(){const[config,set]=useState(initial);const[models,setModels]=useState(['qwen:8b','embed:test']);return <ModelSettings config={config} saved={initial} models={models} candidates={Array.from({length:9},(_,i)=>'model-'+i)} presets={{OpenAI:'https://example.com/v1',Custom:''}} providerModels={{OpenAI:['model-0']}} test={{status:'idle',message:''}} onConnection={patch=>set(c=>({...c,online:{...c.online,...patch}}))} onRoute={chat=>set(c=>({...c,chat,agent:chat,rag:chat}))} onSelect={id=>set(c=>({...c,chat:route,activeOnlineProfileId:id,online}))} onCreate={()=>set(c=>({...c,chat:route,activeOnlineProfileId:null,online:{...online,name:'',apiKey:''}}))} onDelete={()=>{window.deleted=true}} onTest={()=>{window.tested=true}} onRefreshModels={setModels}/>};document.body.style.overflow='auto';createRoot(document.getElementById('root')).render(<Fixture/>);`)
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`
  fs.writeFileSync(runner, `const {app,BrowserWindow}=require('electron');const fs=require('node:fs');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',${JSON.stringify(path.join(output, 'profile'))});app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1080,height:1000,webPreferences:{sandbox:true}});const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});const run=code=>win.webContents.executeJavaScript(code);const settle=()=>new Promise(r=>setTimeout(r,100));const click=async text=>{assert.ok(await run('Boolean(Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+'))'));await run('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+').click()');await settle()};const select=async value=>{await run('document.querySelector("#saved-model-profile").click()');await settle();const label=value==='local'?'Ollama · 本地连接':value==='new'?'新连接 · 在线服务 / 自定义 API':'测试连接 · OpenAI';await run('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title==='+JSON.stringify(label)+').click()');await settle()};try{
await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await run('Boolean(document.querySelector("#model-api-key"))'))break;await settle()}
assert.equal(await run('Array.from(document.querySelectorAll("input")).every(el=>!el.spellcheck)'),true);assert.equal(await run('Array.from(document.querySelectorAll("input,button[aria-haspopup=listbox]")).every(el=>getComputedStyle(el).borderTopWidth==="0px" && getComputedStyle(el).boxShadow==="none")'),true);assert.equal(await run('document.querySelector("#model-api-key").type'),'password');await click('显示');assert.equal(await run('document.querySelector("#model-api-key").type'),'text');await click('model-3');assert.equal(await run('document.querySelector("input[placeholder*=模型]").value'),'model-3');await click('测试连接并获取模型');assert.equal(await run('window.tested'),true);
await run('(()=>{const el=document.querySelector("input[type=search]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"missing");el.dispatchEvent(new Event("input",{bubbles:true}))})()');await settle();assert.ok(await run('document.body.textContent.includes("没有匹配的模型")'));
await select('local');assert.equal(await run('Boolean(document.querySelector("#model-api-key"))'),false);assert.equal(await run('document.body.textContent.includes("embed:test")'),false);await run('window.failRefresh=true');await click('刷新模型');assert.ok(await run('document.body.textContent.includes("获取失败")'));await run('window.failRefresh=false');await click('刷新模型');assert.ok(await run('document.body.textContent.includes("已发现 1 个聊天模型")'));
fs.writeFileSync(${JSON.stringify(path.join(output, 'local.png'))},(await win.webContents.capturePage()).toPNG());await select('profile:fixture');assert.equal(await run('document.querySelector("#model-api-key").type'),'password');assert.equal(await run('document.querySelector("input[type=search]").value'),'');await click('删除');assert.equal(await run('window.deleted'),true);
fs.writeFileSync(${JSON.stringify(path.join(output, 'online.png'))},(await win.webContents.capturePage()).toPNG());for(const width of [720,420]){win.setSize(width,1100);await settle();assert.equal(await run('document.documentElement.scrollWidth>innerWidth'),false);assert.equal(await run('Array.from(document.querySelectorAll("input,button[aria-haspopup=listbox],button")).some(el=>el.getBoundingClientRect().right>innerWidth)'),false)}fs.writeFileSync(${JSON.stringify(path.join(output, 'narrow.png'))},(await win.webContents.capturePage()).toPNG());await click('＋ 添加连接');assert.equal(await run('document.querySelector("#saved-model-profile").textContent.trim()'),'新连接 · 在线服务 / 自定义 API');assert.equal(await run('document.querySelector("#model-api-key").value'),'');assert.deepEqual(errors,[]);console.log('Model settings UI passed: connection switching, key visibility, model selection/search, test action, refresh failure/recovery, delete/add actions, narrow layouts.');app.exit(0)
}catch(error){console.error(error);app.exit(1)}})`)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [runner], { env, windowsHide: true, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', resolve)
  })
  assert.equal(code, 0, 'Model settings UI verification failed')
  console.log(`Screenshots: ${output}`)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
