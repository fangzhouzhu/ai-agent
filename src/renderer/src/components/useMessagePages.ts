import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

// Keep page boundaries stable when a reply streams or new messages are appended.
export const PAGE_SIZE = 8

export function useMessagePages(scrollRef: RefObject<HTMLDivElement>, count: number) {
  const listRef = useRef<HTMLDivElement>(null)
  const heights = useRef(new Map<number, number>())
  const [nearby, setNearby] = useState<Set<number>>(() => new Set())
  const pageCount = Math.ceil(count / PAGE_SIZE)

  useLayoutEffect(() => {
    const root = scrollRef.current
    const list = listRef.current
    if (!root || !list) return
    const observer = new IntersectionObserver(entries => {
      const changes = new Map<number, boolean>()
      for (const entry of entries) {
        const page = Number((entry.target as HTMLElement).dataset.page)
        const keep = entry.isIntersecting || entry.target.matches(':focus-within') ||
          !!entry.target.querySelector('dialog[open], textarea')
        if (!keep && entry.target.childElementCount) {
          heights.current.set(page, entry.boundingClientRect.height)
        }
        changes.set(page, keep)
      }
      setNearby(previous => {
        const next = new Set(previous)
        let changed = false
        for (const [page, keep] of changes) {
          if (next.has(page) === keep) continue
          changed = true
          if (keep) next.add(page)
          else next.delete(page)
        }
        return changed ? next : previous
      })
    }, { root, rootMargin: '640px 0px' })
    for (const page of list.querySelectorAll('[data-page]')) observer.observe(page)
    return () => observer.disconnect()
  }, [scrollRef, pageCount])

  // The tail is always ready for the first paint, streaming and "latest" jumps.
  const firstTailPage = Math.max(0, Math.floor((count - PAGE_SIZE) / PAGE_SIZE))
  const pages = Array.from({ length: pageCount }, (_, index) => ({
    start: index * PAGE_SIZE,
    mounted: index >= firstTailPage || nearby.has(index),
    height: heights.current.get(index) ?? PAGE_SIZE * 144,
  }))
  return { listRef, pages }
}
