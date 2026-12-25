import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
const require=createRequire(import.meta.url)
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sage-deck-ui-'))
const root=process.cwd(), id='.deck-'+process.pid
const html=path.join(root,id+'.html'),tsx=path.join(root,'scripts',id+'.tsx')
const server=await createServer({configFile:false,root,plugins:[react()],server:{host:'127.0.0.1',port:0},logLevel:'error'})
try {
  fs.writeFileSync(html,`<meta charset="UTF-8"><div id="root" style="width:300px"></div><script type="module" src="/scripts/${id}.tsx"></script>`)
  fs.writeFileSync(tsx,`import React from 'react'
import {createRoot} from 'react-dom/client'
import Card from '../src/renderer/src/components/PresentationCard'
import Panel from '../src/renderer/src/components/PictureSettingsPanel'
import {initialPictures} from '../src/shared/presentation'
import '../src/renderer/src/styles/global.css'
window.electronAPI={
  pictureSettings:async()=>initialPictures,savePictures:async()=>{},
  previewDeck:async(file,index)=>({title:'Example',count:3,ratio:'16:9',theme:{background:'16273A',font:'Arial'},page:{notes:'备注',visual:'分镜'},warnings:['全部 3 页：未找到匹配素材'],boxes:[{text:'第'+(index+1)+'页',x:48,y:130,w:800,h:120,color:'FFFFFF',size:42}]}),
  reviseSlide:async()=>{if(!window.allow)throw Error('请重试');return 'new.pptx'},
}
createRoot(document.getElementById('root')).render(<><Card path={'长标题'.repeat(18)+'.pptx'}/><Panel/></>)
`)
  await server.listen()
  const url='http://127.0.0.1:'+server.httpServer.address().port+'/'+id+'.html'
  const file=path.join(temp,'electron.cjs')
  fs.writeFileSync(file,`const {app,BrowserWindow}=require('electron')
const assert=require('node:assert/strict')
app.setPath('userData',${JSON.stringify(path.join(temp,'profile'))})
app.disableHardwareAcceleration()
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1000,height:600,useContentSize:true,webPreferences:{backgroundThrottling:false}})
 const wc=win.webContents,js=s=>wc.executeJavaScript(s),wait=()=>new Promise(r=>setTimeout(r,100))
 await win.loadURL(${JSON.stringify(url)})
 for(let i=0;i<150&&!await js('!!document.querySelector("button")');i++)await wait()
 await wc.debugger.attach('1.3')
 const press=async(key,code)=>{for(const type of ['keyDown','keyUp'])await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code,text:key==='Enter'&&type==='keyDown'?'\\r':undefined});await wait()}
 for (const theme of ['light','dark']){
   await js('document.documentElement.dataset.theme="'+theme+'"')
   await js('document.querySelector("button").focus()')
   await press('Enter',13)
   assert.equal(await js('document.activeElement.textContent'),'关闭')
   assert.equal(await js('document.querySelector("aside details").open'),false)
   assert.equal(await js('document.querySelector("aside").innerText.includes("未找到匹配素材")'),false)
   await js('document.querySelector("aside summary").click()')
   assert.ok(await js('document.querySelector("aside").innerText.includes("全部 3 页")'))
   await press('ArrowRight',39)
   assert.ok(await js('document.querySelector("dialog").textContent.includes("2 / 3")'))
   await press('ArrowLeft',37)
   await press('Tab',9)
   assert.equal(await js('document.activeElement.textContent'),'下一页')
   assert.ok(await js('document.querySelector("dialog").getBoundingClientRect().bottom<=600 && document.querySelector("section").scrollWidth<=301'))
   await press('Escape',27)
   assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'预览演示文稿')
 }
 await press('Enter',13)
 await js('document.querySelector("textarea").focus()')
 await wc.debugger.sendCommand('Input.insertText',{text:'精简标题'})
 const submit='document.querySelector("aside button").click()'
 await wait();await js(submit);await wait()
 assert.equal(await js('document.querySelector("textarea").value'),'精简标题')
 assert.ok(await js('document.querySelector("dialog").textContent.includes("请重试")'))
 await js('window.allow=true;'+submit);await wait()
 assert.ok(await js('document.querySelector("dialog").textContent.includes("new.pptx")'))
 await press('Escape',27)
 await js('document.querySelector("summary").click()');await wait()
 assert.ok(await js('document.querySelector("fieldset input").value==="45"'))
 for (const theme of ['light','dark']) {
   await js('document.documentElement.dataset.theme="'+theme+'"')
   assert.ok(await js('document.querySelector("fieldset").innerText.includes("自动搜索并补绘插画")'))
   assert.ok(await js('document.querySelector("fieldset").scrollWidth<=300'))
 }
 app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})`)
  const proc=spawn(require('electron'),[file],{stdio:'inherit',windowsHide:true})
  if (await new Promise(r=>proc.on('exit',r))) throw Error('演示界面验证失败')
} finally {
  await server.close()
  for (const f of [html,tsx]) fs.rmSync(f,{force:true})
}
