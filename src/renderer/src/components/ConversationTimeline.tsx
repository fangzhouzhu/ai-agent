import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import { timelineSummary } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ConversationTimeline.module.css'

interface Props {
  messages: Message[]
  scrollRef: React.RefObject<HTMLDivElement>
  messageNodes: React.MutableRefObject<Map<string, HTMLDivElement>>
  onJump: (id: string) => void
  onToggleBookmark: (id: string) => void
}

export default function ConversationTimeline({ messages, scrollRef, messageNodes, onJump, onToggleBookmark }: Props) {
  const turns = useMemo(() => messages.flatMap((question, i) => question.role === 'user'
    ? [{ question, answer: messages[i + 1]?.role === 'assistant' ? messages[i + 1] : undefined }]
    : []), [messages])
  const rail = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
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
        const node = messageNodes.current.get(anchors.current[mid].question.id)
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
  }, [turnCount, scrollRef, messageNodes])

  useLayoutEffect(() => {
    if (preview || !rail.current) return
    const tick = rail.current.children[active] as HTMLElement | undefined
    if (tick) rail.current.scrollTop = tick.offsetTop - (rail.current.clientHeight - tick.offsetHeight) / 2
  }, [active, turns.length, preview])

  if (!turns.length) return null

  function jump(id: string) {
    onJump(id)
    setPreview(null)
  }

  function show(index: number) {
    const list = rail.current!
    const tick = list.children[index] as HTMLElement
    setPreview({ index, top: list.offsetTop + tick.offsetTop - list.scrollTop + tick.offsetHeight / 2 })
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
          const hovered = rail.current?.querySelector<HTMLButtonElement>('button:hover')
          if (hovered) show(Number(hovered.dataset.index))
        }}>
        {turns.map(({ question }, index) => {
          const distance = Math.abs(index - (preview?.index ?? active))
          return (
            <button type="button" key={question.id} data-index={index}
              className={styles.tick} aria-current={index === active ? 'step' : undefined}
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
                const next = rail.current?.children[targets[event.key]] as HTMLButtonElement | undefined
                next?.scrollIntoView({ block: 'nearest' })
                next?.focus({ preventScroll: true })
              }}>
              <span style={{ width: Math.max(question.bookmarked ? 12 : 6, 24 - distance * 6) }} />
            </button>
          )
        })}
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
