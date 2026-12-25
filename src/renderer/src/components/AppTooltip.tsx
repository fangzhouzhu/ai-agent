import { useEffect, useRef } from 'react'
import styles from './AppTooltip.module.css'

export default function AppTooltip() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const tooltip = ref.current
    if (!tooltip) return
    tooltip.setAttribute('popover', 'manual')
    let anchor: HTMLElement | null = null
    let title = ''
    let timer: ReturnType<typeof setTimeout> | undefined

    const hide = () => {
      clearTimeout(timer)
      tooltip.hidePopover()
      if (anchor?.getAttribute('title') === '') anchor.setAttribute('title', title)
      anchor = null
    }

    const show = (target: EventTarget | null, delay: number) => {
      const candidate = target instanceof Element ? target.closest('[title], [data-tooltip-overflow]') : null
      if (candidate === anchor && candidate?.getAttribute('title') === '') return
      hide()
      if (!(candidate instanceof HTMLElement) || candidate.matches('iframe, webview')) return
      const overflowOnly = candidate.hasAttribute('data-tooltip-overflow')
      if (overflowOnly && candidate.scrollWidth <= candidate.clientWidth) return
      const value = overflowOnly ? candidate.textContent : candidate.getAttribute('title')
      if (!value?.trim()) return
      anchor = candidate
      title = value
      // An empty title also prevents the browser from showing an inherited tooltip.
      if (!overflowOnly) candidate.setAttribute('title', '')
      timer = setTimeout(() => {
        if (!candidate.isConnected || (overflowOnly ? candidate.textContent !== value : candidate.getAttribute('title') !== '')) { hide(); return }
        const rect = candidate.getBoundingClientRect()
        if (!rect.width || !rect.height) { hide(); return }
        tooltip.textContent = value
        tooltip.showPopover()
        const { width, height } = tooltip.getBoundingClientRect()
        const left = Math.max(8, Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 8))
        const below = rect.bottom + 8
        const top = below + height <= innerHeight - 8 ? below : Math.max(8, rect.top - height - 8)
        tooltip.style.transform = 'translate(' + Math.round(left) + 'px, ' + Math.round(top) + 'px)'
      }, delay)
    }

    const pointerOver = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') show(event.target, 420)
    }
    const pointerOut = (event: PointerEvent) => {
      if (anchor && event.target instanceof Node && anchor.contains(event.target) &&
        !(event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget))) hide()
    }
    const focusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
        show(event.target.querySelector(':scope > [data-tooltip-overflow]') ?? event.target, 500)
      }
    }
    const keyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    document.addEventListener('pointerover', pointerOver, options)
    document.addEventListener('pointerout', pointerOut, options)
    document.addEventListener('pointerdown', hide, options)
    document.addEventListener('focusin', focusIn, options)
    document.addEventListener('focusout', hide, options)
    window.addEventListener('keydown', keyDown, options)
    window.addEventListener('scroll', hide, options)
    window.addEventListener('resize', hide, options)
    window.addEventListener('blur', hide, options)
    return () => { listeners.abort(); hide() }
  }, [])

  return <div ref={ref} className={styles.tooltip} role="tooltip" />
}
