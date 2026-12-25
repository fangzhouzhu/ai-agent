import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Preview } from '../../../shared/presentation'
import { PrimaryButton, FormButton, FormTextarea } from './FormField'
import AppIcon from './AppIcon'
import { showModalWithFocusReturn } from './AppDialogProvider'
import styles from './Presentation.module.css'

function Slide({view}:{view:Preview}) {
  const width = view.ratio==='16:9'?960:720
  return <div className={styles.slide} style={{aspectRatio:width+'/540',background:view.theme.background,fontFamily:view.theme.font}}>
    {view.rendered ? <img alt={view.page.title} src={view.rendered}/> : view.boxes.map((b,i)=><span key={i} style={{
      left:b.x/width*100+'%',top:b.y/540*100+'%',width:b.w/width*100+'%',height:b.h/540*100+'%',
      borderRadius:b.ellipse?'50%':undefined,opacity:b.opacity,color:b.color,background:b.text?undefined:b.color,fontSize:(b.size||1)/width*100+'cqw',
      fontWeight:b.bold?700:400,justifyContent:b.center?'center':'start',textAlign:b.center?'center':'left',
    }}>{b.photo ? <img alt={view.page.visual} src={view.page.image}/> : b.text}</span>)}
  </div>
}
export default function PresentationCard({path,taskView}:{path:string;taskView?:boolean}) {
  const variant = taskView ? 'outline' : 'default'
  const [file,setFile] = useState(path)
  const [index,go] = useState(0)
  const [view,set] = useState<Preview>()
  const [error,fail] = useState('')
  const [retry,reload] = useState(0)
  const [open,show] = useState(false)
  const [busy,wait] = useState(false)
  const [drafts,edit] = useState<Record<number,string>>({})
  const [photo,check] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const name = file.split(/[\\/]/).at(-1)
  useEffect(()=>{
    let active=true
    set(undefined); fail('')
    window.electronAPI.previewDeck(file,index).then(data=>{if(active)set(data)},e=>{if(active)fail(String(e))})
    return ()=>{active=false}
  },[file,index,retry])
  useLayoutEffect(()=>{
    if (open && dialog.current) return showModalWithFocusReturn(dialog.current)
  },[open])
  const move = (next:number) => {
    if (view && next>=0 && next<view.count && !busy) { go(next); check(false) }
  }
  async function revise() {
    wait(true); fail('')
    try {
      setFile(await window.electronAPI.reviseSlide(file,index,drafts[index],photo))
      edit({...drafts,[index]:''}); check(false)
    } catch(e) {fail(String(e))} finally {wait(false)}
  }
  const actions = <div className={styles.actions}>
    <FormButton variant={variant} onClick={()=>window.electronAPI.openPath(file).then(e=>fail(e||''),e=>fail(String(e)))}>
      {taskView && <AppIcon name="document" size={16}/>}打开文件
    </FormButton>
    <FormButton variant={variant} onClick={()=>window.electronAPI.revealInFolder(file).then(e=>fail(e||''),e=>fail(String(e)))}>
      {taskView && <AppIcon name="folder" size={16}/>}打开文件夹
    </FormButton>
    {file!==path && <FormButton disabled={busy} onClick={()=>setFile(path)}>返回原稿</FormButton>}
  </div>
  const notice = error && <div role="alert">{error} <FormButton onClick={()=>reload(retry+1)}>重试预览</FormButton></div>
  return <section className={styles.card} aria-label="演示文稿">
    {view && <button className={styles.thumb} aria-label="预览演示文稿" onClick={()=>show(true)}><Slide view={view}/></button>}
    <strong>{name}</strong>
    {view ? <div className={styles.actions}><FormButton variant={variant} onClick={()=>show(true)}>
      {taskView && <AppIcon name="edit" size={16}/>}预览与修改
    </FormButton>
      <span>{view.count} 页 · {view.ratio} {view.warnings.length>0 && ' · 有配图提示'}</span></div> : !error && <span role="status">正在加载预览…</span>}
    {actions}{!open && notice}
    {open && <dialog ref={dialog} className={styles.dialog} aria-label="逐页预览" onCancel={()=>show(false)} onKeyDown={e=>{
      if (e.target instanceof HTMLTextAreaElement) return
      if (e.key==='ArrowLeft') move(index-1)
      if (e.key==='ArrowRight') move(index+1)
    }}>
      <header><strong>{name}</strong><FormButton onClick={()=>show(false)}>关闭</FormButton></header>
      <div className={styles.body}>
        <div>{view ? <Slide view={view}/> : !error && <span role="status">正在加载页面…</span>}
          <div className={styles.actions}>
            <FormButton disabled={!view||!index||busy} onClick={()=>move(index-1)}>上一页</FormButton>
            <span aria-live="polite">{index+1} / {view?.count || '…'}</span>
            <FormButton disabled={!view||index+1===view.count||busy} onClick={()=>move(index+1)}>下一页</FormButton>
          </div>
          <small>{view?.rendered?'PowerPoint 渲染预览':'版式预览，字体和换行以 PowerPoint 为准。'}</small>
        </div>
        <aside>
          {!!view?.warnings.length && <details>
            <summary>配图说明（{view.warnings.length} 项）</summary>
            {view.warnings.map(w=><p key={w}>{w}</p>)}
          </details>}
          {view && <details><summary>演讲备注与配图描述</summary><p>{view.page.notes}</p><p>{view.page.visual}</p><p>{view.page.source}</p></details>}
          <label>修改第 {index+1} 页<FormTextarea rows={3} value={drafts[index]||''} disabled={busy} onChange={e=>edit({...drafts,[index]:e.target.value})} placeholder="例如，改为时间轴并精简文字"/></label>
          <label><input type="checkbox" disabled={busy} checked={photo} onChange={e=>check(e.target.checked)}/> 重新生成配图（可能收费）</label>
          <PrimaryButton icon="compose" disabled={busy||!view||!drafts[index]?.trim()} onClick={revise}>{busy?'正在改写…':'使用默认 Agent 模型改写并另存'}</PrimaryButton>
          {notice}
        </aside>
      </div>
      {actions}
    </dialog>}
  </section>
}
