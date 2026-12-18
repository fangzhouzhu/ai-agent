import React, { useState } from 'react'
import CustomSelect from './CustomSelect'
import { FormInput } from './FormField'
import AppIcon from './AppIcon'
import styles from './ProjectSelect.module.css'

interface Props {
  projects: Array<{ id: string; name: string }>
  projectId: string | null
  onSelectProject: (id: string | null) => void
  onCreate?: () => void
  knowledgeBases?: Array<{ id: string; name: string }>
  knowledgeBaseId?: string | null
  onSelectKnowledgeBase?: (id: string | null) => void
  knowledgeState?: 'loading' | 'error' | 'ready'
  onRetryKnowledge?: () => void
  disabled?: boolean
}

const pickerLabel = '选择项目/知识库'
const tabs = [{ value: 'project', label: '项目' }, { value: 'knowledge', label: '知识库' }]

export default function ProjectSelect({
  projects, projectId, onSelectProject, onCreate, disabled,
  knowledgeBases = [], knowledgeBaseId, onSelectKnowledgeBase, knowledgeState = 'ready', onRetryKnowledge,
}: Props) {
  const [query, setQuery] = useState('')
  const initialTab = knowledgeBaseId ? 'knowledge' : 'project'
  const [tab, setTab] = useState(initialTab)
  const selectedProject = projects.find(project => project.id === projectId)
  const selectedKnowledge = knowledgeBases.find(base => base.id === knowledgeBaseId)
  const knowledgeName = selectedKnowledge?.name ?? (knowledgeBaseId
    ? knowledgeState === 'ready' ? '知识库已移除' : '已选知识库'
    : undefined)
  const selection = [selectedProject?.name, knowledgeName].filter(Boolean).join(' / ')
  const isKnowledge = tab === 'knowledge'
  const label = isKnowledge ? '知识库' : '项目'
  const items = isKnowledge ? knowledgeBases : projects
  const currentId = isKnowledge ? knowledgeBaseId : projectId
  const matches = items.filter(item => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const options = [
    ...matches.map(item => ({ value: `item:${item.id}`, label: item.name })),
    ...(!isKnowledge && onCreate ? [{ value: 'create', label: '新建项目' }] : []),
    { value: 'none', label: isKnowledge ? '不使用所选知识库' : '不在项目中工作' },
  ]
  const searchLabel = `搜索${label}`
  const empty = isKnowledge && knowledgeState === 'error'
    ? <div className={styles.empty}><p role="alert">读取知识库失败。</p><button type="button" className="ui-btn" onClick={onRetryKnowledge}>重试</button></div>
    : isKnowledge && knowledgeState === 'loading' && !items.length
      ? <p role="status" className={styles.empty}>正在读取知识库…</p>
      : !matches.length && <p role="status" className={styles.empty}>{items.length ? `未找到匹配的${label}` : `暂无${label}`}</p>

  return <CustomSelect
    size="compact"
    rootClassName={styles.root}
    menuClassName={styles.menu}
    ariaLabel={selection ? `${pickerLabel}：${selection}` : pickerLabel}
    title={selection || pickerLabel}
    disabled={disabled}
    value={currentId ? `item:${currentId}` : 'none'}
    options={options}
    onChange={next => {
      if (next === 'create') onCreate?.()
      else (isKnowledge ? onSelectKnowledgeBase : onSelectProject)?.(next === 'none' ? null : next.slice('item:'.length))
    }}
    tabs={onSelectKnowledgeBase ? { items: tabs, value: tab, onChange: next => { setTab(next); setQuery('') } } : undefined}
    search={{
      reset: () => { setQuery(''); setTab(initialTab) },
      field: <FormInput search aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={event => setQuery(event.target.value)} />,
      empty,
    }}
    renderValue={() => <span className={styles.row}><AppIcon name={knowledgeBaseId && !projectId ? 'knowledge' : 'folder'} size={16} /><span>{selection || pickerLabel}</span></span>}
    renderOption={option => (
      <span className={styles.row}>
        <AppIcon name={option.value === 'create' ? 'plus' : option.value === 'none' ? 'close' : isKnowledge ? 'knowledge' : 'folder'} size={16} />
        <span>{option.label}</span>
      </span>
    )}
  />
}
