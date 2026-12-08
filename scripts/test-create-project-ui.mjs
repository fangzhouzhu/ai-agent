import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const root = process.cwd();
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-create-project-ui-'));
const fixture = path.join(root, 'scripts', `.create-project-${process.pid}.tsx`);
const html = path.join(root, `.create-project-${process.pid}.html`);
const electronFile = path.join(output, 'capture.cjs');
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`);
fs.writeFileSync(fixture, `import React, {useState} from 'react'; import {createRoot} from 'react-dom/client'; import CreateProjectDialog from '../src/renderer/src/components/CreateProjectDialog'; import '../src/renderer/src/styles/global.css';
window.electronAPI={projects:{pickSource:async()=>window.cancelPick?null:{token:'selected-folder',path:'D:/github/source'},create:async(token,name)=>{window.created={token,name};return {id:'new',name,root:'D:/github/source',createdAt:0}}}};
function Fixture(){const [open,setOpen]=useState(true);return <><button onClick={()=>setOpen(true)}>新建项目</button>{open&&<CreateProjectDialog onClose={()=>setOpen(false)} onCreated={()=>setOpen(false)}/>}</>};document.body.style.margin='0';createRoot(document.getElementById('root')).render(<Fixture/>);`);
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`;
  fs.writeFileSync(electronFile, `const {app,BrowserWindow}=require('electron'); const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',path.join(${JSON.stringify(output)},'profile'));app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1120,height:840,webPreferences:{sandbox:true,backgroundThrottling:false}});const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});try{await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await win.webContents.executeJavaScript('Boolean(document.querySelector("dialog[open]"))'))break;await new Promise(r=>setTimeout(r,50));}
const js=code=>win.webContents.executeJavaScript(code); const wait=()=>new Promise(r=>setTimeout(r,100));
const click=async text=>{await js('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==='+JSON.stringify(text)+')?.click()');await wait()};
assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'项目名称');assert.ok(await js('(()=>{const r=document.querySelector("dialog").getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<2 && Math.abs(r.top+r.height/2-innerHeight/2)<2})()'));
assert.equal(await js('document.querySelector("button[type=submit]").disabled'),true);
await win.webContents.capturePage();await wait();fs.writeFileSync(path.join(${JSON.stringify(output)},'create-project.png'),(await win.webContents.capturePage()).toPNG());
await js('window.cancelPick=true');await click('添加');assert.equal(await js('window.created'),undefined);assert.equal(await js('document.querySelector("button[type=submit]").disabled'),true);
await js('window.cancelPick=false');await click('添加');assert.equal(await js('window.created'),undefined);assert.equal(await js('document.querySelector("input").value'),'source');
await js('(()=>{const el=document.querySelector("input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"自定义项目");el.dispatchEvent(new Event("input",{bubbles:true}));})()');await wait();
await click('创建项目');assert.deepEqual(await js('window.created'),{token:'selected-folder',name:'自定义项目'});assert.equal(await js('Boolean(document.querySelector("dialog[open]"))'),false);
await click('新建项目');await click('取消');assert.equal(await js('Boolean(document.querySelector("dialog[open]"))'),false);
await click('新建项目');await js('document.querySelector("dialog").dispatchEvent(new Event("cancel",{cancelable:true}))');await wait();assert.equal(await js('Boolean(document.querySelector("dialog[open]"))'),false);
win.setSize(400,650);await click('新建项目');assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false);
assert.deepEqual(errors,[]);console.log('Create project UI checks passed: focus, required fields, folder cancellation, deferred creation, custom name, cancel, Escape, narrow layout.');console.log(${JSON.stringify(output)});app.exit(0);}catch(e){console.error(e);app.exit(1)}});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [electronFile], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve); });
  if (code !== 0) throw new Error(`UI verification failed: ${code}`);
} finally { await server.close(); for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file); }
