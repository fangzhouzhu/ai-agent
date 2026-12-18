import { FormInput } from './FormField'
import React, { useEffect, useRef, useState } from 'react'
import type { ConversationSearchHit, Project } from '../../../preload'
import AppIcon from './AppIcon'
import { showModalWithFocusReturn } from './AppDialogProvider'
import styles from './ConversationSearch.module.css'

export default function ConversationSearch({ projects, onClose, onSelect }: {
  projects: Project[]
  onClose: () => void
  onSelect: (hit: ConversationSearchHit) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ConversationSearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(0)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const close = showModalWithFocusReturn(element)
    input.current?.focus({ preventScroll: true })
    return close
  }, [])
  useEffect(() => {
    let stale = false
    setResults([]); setSelected(0); setError(''); setHasMore(false)
    if (!query.trim()) { setSearching(false); return }
    setSearching(true)
    const timer = setTimeout(() => {
      window.electronAPI.storage.search(query).then(response => {
        if (!stale) { setResults(response.results); setHasMore(response.hasMore) }
      }).catch(error => { if (!stale) setError(String(error.message || error)) })
        .finally(() => { if (!stale) setSearching(false) })
    }, 180)
    return () => { stale = true; clearTimeout(timer) }
  }, [query])
  const highlight = (text: string) => {
    const terms = query.trim().split(/\s+/).filter(Boolean).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (!terms.length) return text
    return text.split(new RegExp(`(${terms.join('|')})`, 'gi')).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)
  }
  const move = (step: number) => {
    const index = (selected + step + results.length) % results.length
    setSelected(index)
    document.getElementById(`chat-search-result-${index}`)?.scrollIntoView({ block: 'nearest' })
  }
  return <dialog ref={dialog} className={styles.dialog} aria-label="搜索聊天记录" onCancel={onClose}
    onClick={event => { if (event.target === dialog.current) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose() } }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !results.length || searching) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); move(event.key === 'ArrowDown' ? 1 : -1) }
      if (event.key === 'Enter' && event.target === input.current) { event.preventDefault(); onSelect(results[selected]) }
    }}>
    <header className={styles.header}>
      <div className={styles.field}>
        <AppIcon name="search" size={16} aria-hidden="true" />
        <FormInput search ref={input} value={query} maxLength={256} onChange={event => setQuery(event.target.value)} placeholder="搜索对话标题或聊天内容…" aria-label="搜索聊天内容" role="combobox" aria-controls="chat-search-results" aria-expanded={results.length > 0} aria-activedescendant={results.length ? `chat-search-result-${selected}` : undefined} autoComplete="off" />
      </div>
      <button onClick={onClose} title="关闭搜索" aria-label="关闭搜索"><AppIcon name="close" size={18} /></button>
    </header>
    <div className={styles.results} id="chat-search-results" role="listbox" aria-label="聊天搜索结果" aria-busy={searching}>
      {!query.trim() ? <div className={styles.empty}><AppIcon name="search" size={28} /><strong>查找聊过的内容</strong><span>搜索所有普通对话和项目对话，多个关键词用空格分隔。</span></div>
        : searching ? <div className={styles.empty} role="status">正在搜索本地聊天记录…</div>
        : error ? <div className={styles.empty} role="alert">{error}</div>
        : !results.length ? <div className={styles.empty}>没有找到匹配内容，试试其他关键词。</div>
        : results.map((hit, index) => <button key={`${hit.conversationId}-${hit.messageId ?? 'title'}`} id={`chat-search-result-${index}`} role="option" aria-selected={selected === index} tabIndex={-1} className={`${styles.result} ${selected === index ? styles.selected : ''}`} onMouseMove={() => setSelected(index)} onClick={() => onSelect(hit)}>
          <span className={styles.resultIcon}><AppIcon name={hit.projectId ? 'folder' : 'chat'} size={18} /></span>
          <span className={styles.copy}><span className={styles.title}>{highlight(hit.title)}</span><span className={styles.snippet}>{highlight(hit.snippet)}</span><span className={styles.meta}>{hit.projectId ? projects.find(project => project.id === hit.projectId)?.name ?? '项目对话' : '普通对话'} · {hit.role === 'user' ? '你的消息' : hit.role === 'assistant' ? 'AI 回复' : '标题匹配'}</span></span>
        </button>)}
    </div>
    <footer className={styles.footer}><span>{hasMore ? '已显示前 100 条，请细化关键词' : query.trim() && !searching && !error ? `${results.length} 条匹配` : '仅搜索本地聊天记录'}</span><span>↑ ↓ 选择 · Enter 打开 · Esc 关闭</span></footer>
  </dialog>
}
