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
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-approval-settings-ui-'))
const fixture = path.join(root, 'scripts', `.approval-settings-${process.pid}.tsx`)
const html = path.join(root, `.approval-settings-${process.pid}.html`)
const runner = path.join(output, 'check.cjs')
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
fs.writeFileSync(fixture, `import React from 'react';import{createRoot}from'react-dom/client';import Dialog from '../src/renderer/src/components/AppDialogProvider';import Tooltip from '../src/renderer/src/components/AppTooltip';import ApprovalSettings from '../src/renderer/src/components/ApprovalSettings';import '../src/renderer/src/styles/global.css';window.saved={regular:'auto',task:'full'};window.updates=[];window.electronAPI={approvalMode:{getSettings:async()=>window.saved,set:async(mode,scope)=>{if(window.failSave)throw Error('disk full');window.updates.push({mode,scope});window.saved={...window.saved,[scope]:mode};return mode}}};document.body.style.overflow='auto';createRoot(document.getElementById('root')).render(<Dialog><ApprovalSettings/><Tooltip/></Dialog>);`)
const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`
  fs.writeFileSync(runner, `const{app,BrowserWindow}=require('electron');const fs=require('node:fs');const assert=require('node:assert/strict');app.disableHardwareAcceleration();app.setPath('userData',${JSON.stringify(path.join(output,'profile'))});app.whenReady().then(async()=>{const win=new BrowserWindow({show:false,width:1080,height:720,webPreferences:{sandbox:true,backgroundThrottling:false}}),run=code=>win.webContents.executeJavaScript(code),settle=()=>new Promise(r=>setTimeout(r,100));const select=async(scope,label)=>{await run('document.querySelector('+JSON.stringify('[aria-label="'+scope+'审批模式"]')+').click()');await settle();await run('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.title==='+JSON.stringify(label)+').click()');await settle()};try{await win.loadURL(${JSON.stringify(url)});for(let i=0;i<100;i++){if(await run('document.querySelectorAll("button[aria-haspopup=listbox]:not(:disabled)").length===2'))break;await settle()}
assert.equal(await run('document.querySelectorAll("button[aria-haspopup=listbox]").length'),2);assert.equal(await run('document.querySelectorAll("input,[role=switch]").length'),0);assert.equal(await run('document.body.textContent.includes("工作区授权")||document.body.textContent.includes("文件恢复")'),false);
fs.writeFileSync(${JSON.stringify(path.join(output,'overview.png'))},(await win.webContents.capturePage()).toPNG());await select('常规','手动审批');assert.deepEqual(await run('window.saved'),{regular:'ask',task:'full'});await select('任务','自动审批');assert.deepEqual(await run('window.saved'),{regular:'ask',task:'auto'});const confirm = async () => { await run('document.querySelector("dialog:modal footer button:last-child").click()'); await settle() }
await select('常规','完全访问')
assert.equal(await run('document.activeElement.textContent.trim()'),'取消')
assert.equal(await run('window.updates.length'),2)
await run('document.querySelector("dialog:modal footer button").click()')
await settle()
assert.equal(await run('window.saved.regular'),'ask')
await select('任务','完全访问')
assert.ok(await run('document.querySelector("dialog:modal").textContent.includes("定时任务")'))
await run('document.querySelector("dialog:modal").dispatchEvent(new Event("cancel",{cancelable:true}))')
await settle()
assert.equal(await run('window.saved.task'),'auto')
await run('window.failSave=true');await select('常规','完全访问');await confirm();assert.equal(await run('document.querySelector("[aria-label=常规审批模式]").textContent.trim()'),'手动审批');assert.ok(await run('Boolean(document.querySelector("[role=alert]"))'));await run('window.failSave=false');await select('常规','自动审批');assert.equal(await run('Boolean(document.querySelector("[role=alert]"))'),false);
await run('document.querySelector("[aria-label=常规审批模式]").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))');await settle();assert.equal(await run('document.activeElement.title'),'自动审批');await run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))');assert.equal(await run('document.activeElement.title'),'完全访问');await run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');await settle();assert.equal(await run('window.saved.regular'),'auto');await confirm();assert.equal(await run('window.saved.regular'),'full');
await run('document.querySelector("[aria-label=任务审批模式]").click()');await settle();assert.equal(await run('getComputedStyle(document.querySelector("[role=listbox]")).borderTopWidth'),'0px');assert.equal(await run('document.querySelectorAll("[role=option] small").length'),3);assert.equal(await run('document.querySelectorAll("[role=option] svg").length'),4);
assert.equal(await run('getComputedStyle(document.querySelector("[aria-selected=true]")).backgroundColor'),'rgba(0, 0, 0, 0)');
assert.ok(await run('document.querySelector("[aria-selected=true]").lastElementChild.querySelector("svg")'));
await run('document.querySelector("[role=option]:last-child").dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse"}))');
await new Promise(resolve=>setTimeout(resolve,500));
assert.equal(await run('document.querySelector("[role=tooltip]:popover-open").textContent'),'完全访问');
await settle();await win.webContents.capturePage();await settle();fs.writeFileSync(${JSON.stringify(path.join(output,'expanded.png'))},(await win.webContents.capturePage()).toPNG());await run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');await settle();assert.equal(await run('Boolean(document.querySelector("[role=listbox]"))'),false);
win.setSize(420,760);await settle();assert.equal(await run('document.documentElement.scrollWidth>innerWidth'),false);assert.equal(await run('Array.from(document.querySelectorAll("button")).some(el=>el.getBoundingClientRect().right>innerWidth)'),false);fs.writeFileSync(${JSON.stringify(path.join(output,'narrow.png'))},(await win.webContents.capturePage()).toPNG());await run("document.documentElement.dataset.theme='dark'");
await select('任务','完全访问');
assert.equal(await run('document.querySelectorAll("dialog:modal li").length'),3);
assert.ok(await run('document.querySelector("dialog:modal").getBoundingClientRect().width < innerWidth'));
await win.webContents.capturePage(); await settle();
fs.writeFileSync(require('node:path').join(__dirname,'confirm-dark.png'),(await win.webContents.capturePage()).toPNG());
await confirm();
assert.equal(await run('window.saved.task'),'full');
console.log('Approval settings UI passed: two scenarios, independent saves, failure recovery, borderless dropdown, keyboard selection and Escape, narrow layout.');app.exit(0)}catch(error){console.error(error);app.exit(1)}})`)
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [runner], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve) })
  assert.equal(code, 0, 'Approval settings UI verification failed')
  console.log(`Screenshots: ${output}`)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
