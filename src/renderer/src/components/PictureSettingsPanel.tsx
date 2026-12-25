import React, { useState } from 'react'
import { initialPictures, type PictureSettings } from '../../../shared/presentation'
import { PrimaryButton, FormButton, FormInput, FormNumberInput, FormSelect } from './FormField'
import styles from './Presentation.module.css'

const modes = [
  {value:'auto',label:'自动搜索并补绘插画'},
  {value:'off',label:'仅使用指定素材'}, {value:'local',label:'仅附件'}, {value:'web',label:'搜索网络图片'},
  {value:'ai',label:'AI 原创配图'}, {value:'mixed',label:'先搜索，缺图时使用 AI'},
]
export default function PictureSettingsPanel() {
  const [cfg,set] = useState<PictureSettings>(initialPictures)
  const [saved,secret] = useState(false)
  const [ready,loaded] = useState(false)
  const [busy,wait] = useState(false)
  const [status,report] = useState('')
  const [error,fail] = useState('')
  const ai = ['ai','mixed'].includes(cfg.mode)
  async function action(kind:'load'|'test'|'save') {
    wait(true); fail(''); report('')
    try {
      if (kind!=='load') await window.electronAPI.savePictures(cfg,kind==='test')
      if (kind!=='test') {
        const value = await window.electronAPI.pictureSettings()
        set(value); secret(value.saved); loaded(true)
      }
      report(kind==='load'?'':kind==='test'?'已连接模型列表，未调用生图接口。':'已保存')
    } catch(e) { fail(String(e)) } finally { wait(false) }
  }
  return <details className={styles.config} onToggle={e=>{if(e.currentTarget.open && !ready && !busy) void action('load')}}>
    <summary>演示文稿与配图</summary>
    {ready && <fieldset disabled={busy}>
      <label>图片来源<FormSelect ariaLabel="图片来源" options={modes} value={cfg.mode} onChange={mode=>set({...cfg,mode:mode as PictureSettings['mode']})}/></label>
      <label>生成时限（分钟）<FormNumberInput min={5} max={120} value={cfg.minutes} onChange={e=>set({...cfg,minutes:Number(e.target.value)})}/></label>
      {ai && <>
        <label>兼容 API 根地址<FormInput type="url" placeholder="https://…/v1" value={cfg.baseUrl} onChange={e=>set({...cfg,baseUrl:e.target.value})}/></label>
        <label>图片模型<FormInput value={cfg.model} onChange={e=>set({...cfg,model:e.target.value})}/></label>
        <label>图片服务密钥<FormInput type="password" autoComplete="off" placeholder={saved?'已保存，同地址留空保留':'API Key'} value={cfg.apiKey} onChange={e=>set({...cfg,apiKey:e.target.value})}/></label>
        <label>图片质量<FormSelect ariaLabel="图片质量" options={['auto','low','medium','high'].map((value,i)=>({value,label:['自动','低','中','高'][i]}))} value={cfg.quality} onChange={quality=>set({...cfg,quality})}/></label>
        <label>并发数量<FormNumberInput min={1} max={4} value={cfg.concurrency} onChange={e=>set({...cfg,concurrency:Number(e.target.value)})}/></label>
      </>}
    </fieldset>}
    {ai && <p>开启后会向图片服务发送分镜描述，每页最多生成一张，服务商可能按次收费。选择“仅使用指定素材”并保存可清除密钥。</p>}
    {cfg.mode==='auto' && <p>先搜索公开图片。明确要求配图且缺少素材时，使用当前模型按分镜绘制矢量插画，可能产生额外模型费用。需要真实照片时请选择网络图片。</p>}
    {['web','mixed','auto'].includes(cfg.mode) && <p>会用主题关键词或标题搜索公开图片，请核对图片内容和使用许可。</p>}
    <div className={styles.actions}>
      {ready && <PrimaryButton icon="check" disabled={busy} onClick={()=>action('save')}>保存演示设置</PrimaryButton>}
      {ai && <FormButton disabled={busy} onClick={()=>action('test')}>测试连接</FormButton>}
      {error && !ready && <FormButton onClick={()=>action('load')}>重试</FormButton>}
      <span role="status">{busy?'处理中…':status}</span>
    </div>
    {error && <p role="alert">{error}</p>}
  </details>
}
