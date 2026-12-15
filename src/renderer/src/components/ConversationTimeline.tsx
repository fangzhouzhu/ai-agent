import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import { PAGE_SIZE } from './useMessagePages'
import { timelineSummary } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ConversationTimeline.module.css'

const TICK_HEIGHT = 12
const BUFFER = 12

interface Props {
  messages: Message[]
  scrollRef: React.RefObject<HTMLDivElement>
  listRef: React.RefObject<HTMLDivElement>
  messageNodes: React.MutableRefObject<Map<string, HTMLDivElement>>
  onJump: (id: string) => void
  onToggleBookmark: (id: string) => void
}

export default function ConversationTimeline({ messages, scrollRef, listRef, messageNodes, onJump, onToggleBookmark }: Props) {
  const turns = useMemo(() => messages.flatMap((question, i) => question.role === 'user'
    ? [{ question, page: Math.floor(i / PAGE_SIZE), answer: messages[i + 1]?.role === 'assistant' ? messages[i + 1] : undefined }]
    : []), [messages])
  const rail = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(Math.max(0, turns.length - 1))
  const [viewport, setViewport] = useState({ first: 0, end: 0 })
  const pendingFocus = useRef<number | null>(null)
  const [preview, setPreview] = useState<{ index: number; top: number } | null>(null)
  const selected = preview && turns[preview.index]

  // Streaming updates change the answer text, but the anchors stay the same.
  const anchors = useRef(turns)
  useLayoutEffect(() => { anchors.current = turns }, [turns])
  const turnCount = turns.length
  useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !turnCount) return
    // Locate the last question above the reading line without measuring every message.
    const update = () => {
      const line = scroll.getBoundingClientRect().top + Math.min(80, scroll.clientHeight / 4)
      let low = 0
      let high = turnCount
      while (low + 1 < high) {
        const mid = (low + high) >> 1
        const { question, page } = anchors.current[mid]
        const node = messageNodes.current.get(question.id) ?? listRef.current?.children[page]
        if (node && node.getBoundingClientRect().top <= line) low = mid
        else high = mid
      }
      const atEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1
      setActive(atEnd ? turnCount - 1 : low)
    }
    const observer = new ResizeObserver(update)
    observer.observe(scroll)
    if (scroll.firstElementChild) observer.observe(scroll.firstElementChild)
    scroll.addEventListener('scroll', update)
    update()
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', update)
    }
  }, [turnCount, scrollRef, listRef, messageNodes])

  const updateViewport = React.useCallback(() => {
    const list = rail.current
    if (!list) return
    const first = Math.max(0, Math.floor(list.scrollTop / TICK_HEIGHT) - BUFFER)
    const end = Math.ceil((list.scrollTop + list.clientHeight) / TICK_HEIGHT) + BUFFER
    setViewport(old => old.first === first && old.end === end ? old : { first, end })
  }, [])

  useLayoutEffect(() => {
    const list = rail.current
    if (!list || preview) return
    list.scrollTop = (active + 0.5) * TICK_HEIGHT - list.clientHeight / 2
    updateViewport()
  }, [active, turnCount, preview, updateViewport])

  useLayoutEffect(() => {
    if (!rail.current) return
    const observer = new ResizeObserver(updateViewport)
    observer.observe(rail.current)
    return () => observer.disconnect()
  }, [turnCount, updateViewport])

  useLayoutEffect(() => {
    const index = pendingFocus.current
    if (index === null) return
    const button = rail.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)
    if (button) {
      pendingFocus.current = null
      button.focus({ preventScroll: true })
    }
  }, [viewport])

  if (!turns.length) return null

  function jump(id: string) {
    onJump(id)
    setPreview(null)
  }

  function show(index: number) {
    const list = rail.current!
    setPreview({ index, top: list.offsetTop + (index + 0.5) * TICK_HEIGHT - list.scrollTop })
  }

  return (
    <nav className={styles.timeline} aria-label="对话导航"
      onMouseLeave={() => setPreview(null)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPreview(null) }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          rail.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: true })
          setPreview(null)
        }
      }}>
      <div ref={rail} className={styles.rail}
        onScroll={() => {
          updateViewport()
          const hovered = rail.current?.querySelector<HTMLButtonElement>('button:hover')
          if (hovered) show(Number(hovered.dataset.index))
        }}>
        <div style={{ height: turns.length * TICK_HEIGHT }}>
          {turns.slice(viewport.first, viewport.end).map(({ question }, offset) => {
            const index = viewport.first + offset
            const distance = Math.abs(index - (preview?.index ?? active))
            return (
              <button type="button" key={question.id} data-index={index}
                className={styles.tick} style={{ top: index * TICK_HEIGHT, height: TICK_HEIGHT }} aria-current={index === active ? 'step' : undefined}
                aria-label={`第 ${index + 1} 轮${question.bookmarked ? '，已添加书签' : ''}，${timelineSummary(question).slice(0, 60)}`}
                data-saved={question.bookmarked} data-selected={distance === 0}
                tabIndex={index === (preview?.index ?? active) ? 0 : -1}
                onMouseEnter={() => show(index)} onFocus={() => show(index)}
                onClick={() => jump(question.id)}
                onKeyDown={event => {
                  const targets: Record<string, number> = {
                    ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: turns.length - 1,
                  }
                  if (!Object.hasOwn(targets, event.key)) return
                  event.preventDefault()
                  const next = targets[event.key]
                  const list = rail.current
                  if (!list || next < 0 || next >= turns.length) return
                  const button = list.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)
                  if (button) {
                    button.scrollIntoView({ block: 'nearest' })
                    button.focus({ preventScroll: true })
                  } else {
                    pendingFocus.current = next
                    list.scrollTop = next * TICK_HEIGHT
                    updateViewport()
                  }
                }}>
                <span style={{ width: Math.max(question.bookmarked ? 12 : 6, 24 - distance * 6) }} />
              </button>
            )
          })}
        </div>
      </div>
      {selected && (
        <div className={styles.preview} style={{ top: `clamp(50px, ${preview.top}px, 100% - 50px)` }}>
          <button type="button" className={styles.jump} onClick={() => jump(selected.question.id)}>
            <strong>{timelineSummary(selected.question)}</strong>
            <span>{timelineSummary(selected.answer)}</span>
          </button>
          <button type="button" className={styles.bookmark}
            title={selected.question.bookmarked ? '移除书签' : '添加书签'}
            aria-pressed={!!selected.question.bookmarked}
            onClick={() => onToggleBookmark(selected.question.id)}>
            <AppIcon name="bookmark" size={16} />
          </button>
        </div>
      )}
    </nav>
  )
}
