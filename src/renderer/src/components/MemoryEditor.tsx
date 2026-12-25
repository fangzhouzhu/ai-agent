import { PrimaryButton, FormTextarea } from './FormField'
import React, { useEffect, useState } from 'react'
import type { MemorySettings } from '../../../shared/memory'
import type { KnowledgeBase, Project } from '../../../preload'
import styles from './Workbench.module.css'

export default function MemoryEditor({ project }: { project: Project | null }) {
  const [draft, setDraft] = useState<MemorySettings>()
  const [bases, setBases] = useState<KnowledgeBase[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const api = window.electronAPI
    void api.memory.get(project?.id).then(value => { if (live) setDraft(value) }).catch(e => { if (live) setStatus(e.message) })
    if (project) void api.kb.list().then(value => { if (live) setBases(value) }).catch(e => { if (live) setStatus(e.message) })
    return () => { live = false }
  }, [project?.id])
  if (!draft) return <p role="status">{status || '正在读取记忆…'}</p>
  const update = (change: Partial<MemorySettings>) => { setDraft({ ...draft, ...change }); setStatus('尚未保存') }
  return <>
    <p className={styles.muted}>手动填写，保存在本机。启用后将随对话发送给所选模型，请勿填写密钥。清空后保存可移除记忆。</p>
    {(['personal', 'project'] as const).map(key => {
      if (key === 'project' && !project) return null
      const value = draft[key]
      const name = key === 'personal' ? '个人偏好 · 所有对话' : '项目约定 · ' + project?.name
      return <section className={styles.card} key={key}>
        <label className={styles.row}><input type="checkbox" checked={value.enabled} onChange={e => update({ [key]: { ...value, enabled: e.target.checked } })} />{name}</label>
        <FormTextarea aria-label={name} maxLength={4000} value={value.text}
          placeholder={key === 'personal' ? '例如，使用中文，先给结论。' : '记录构建命令、项目规范和已验证的解决方法。'}
          onChange={e => update({ [key]: { ...value, text: e.target.value } })} />
        <span className={styles.muted}>{value.text.length} / 4000</span>
      </section>
    })}
    {project && <section className={styles.card}>
      <h3>项目知识库</h3>
      <p className={styles.muted}>每次提问检索所选知识库，最多附带 4 条相关片段。{!bases.length && '可在「更多 → 知识库」中创建。'}</p>
      {[...new Set([...bases.map(k => k.id), ...draft.kbIds])].map(id => <label key={id} className={styles.row}>
        <input type="checkbox" checked={draft.kbIds.includes(id)} onChange={e => update({ kbIds: e.target.checked ? [...draft.kbIds, id] : draft.kbIds.filter(k => k !== id) })} />
        {bases.find(k => k.id === id)?.name ?? '已失效的知识库'}
      </label>)}
    </section>}
    <div className={styles.row + ' ' + styles.saveBar}>
      <PrimaryButton icon="check" disabled={busy} onClick={async () => {
        setBusy(true)
        try {
          const saved = await window.electronAPI.memory.save(project?.id, draft)
          setDraft(current => current === draft ? saved : current)
          setStatus('已保存，下次提问生效')
        } catch (e) { setStatus((e as Error).message) } finally { setBusy(false) }
      }}>保存设置</PrimaryButton>
      <span role="status">{status}</span>
    </div>
  </>
}
