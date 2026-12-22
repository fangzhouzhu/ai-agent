import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AppIcon from './AppIcon'
import styles from './CustomSelect.module.css'

export type CustomSelectGroup = { id: string; label: string; description?: string; icon?: React.ReactNode }

export type CustomSelectOption = {
  value: string
  label: string
  disabled?: boolean
  group?: CustomSelectGroup
}

interface Props {
  value: string
  options: CustomSelectOption[]
  onChange: (value: string) => void | Promise<void>
  disabled?: boolean
  title?: string
  id?: string
  ariaLabel?: string
  size?: 'default' | 'compact'
  rootClassName?: string
  triggerClassName?: string
  menuHeading?: string
  menuClassName?: string
  optionClassName?: string
  fixedHeader?: boolean
  tabs?: {
    items: { value: string; label: string }[]
    value: string
    onChange: (value: string) => void
  }
  search?: {
    field: React.ReactNode
    options?: CustomSelectOption[]
    empty?: React.ReactNode
    reset: () => void
  }
  renderValue?: (option: CustomSelectOption) => React.ReactNode
  renderOption?: (option: CustomSelectOption, selected: boolean) => React.ReactNode
  /**
   * Optional settings panel for the highlighted option. It is rendered as a flyout
   * anchored beside the highlighted row (hover or keyboard focus). Returning null hides it.
   */
  renderDetail?: (option: CustomSelectOption, close: () => void) => React.ReactNode
  detailLabel?: string
}

const DETAIL_WIDTH = 248
const DETAIL_GAP = 8

const CustomSelect: React.FC<Props> = ({
  value,
  options,
  onChange,
  disabled = false,
  title,
  id,
  ariaLabel,
  size = 'default',
  rootClassName,
  triggerClassName,
  menuHeading,
  menuClassName,
  optionClassName,
  fixedHeader = false,
  tabs,
  search,
  renderValue,
  renderOption,
  renderDetail,
  detailLabel,
}) => {
  const [isOpen, setIsOpen] = useState(false)
  /** Option currently highlighted in the menu (hover/focus) for the detail panel. */
  const [highlightValue, setHighlightValue] = useState<string | null>(null)
  const open = () => {
    if (disabled || isOpen) return
    search?.reset()
    setHighlightValue(search ? null : options.find(option => option.value === value && !option.disabled)?.value
      ?? options.find(option => !option.disabled)?.value
      ?? null)
    menuShiftRef.current = 0
    setMenuShift(0)
    setIsOpen(true)
  }
  const [menuPlacement, setMenuPlacement] = useState<'below' | 'above'>('below')
  const [menuMaxHeight, setMenuMaxHeight] = useState<number>()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const optionListRef = useRef<HTMLDivElement | null>(null)
  const tabListRef = useRef<HTMLDivElement | null>(null)
  const [tabScroll, setTabScroll] = useState({ overflow: false, left: false, right: false })
  const updateTabScroll = useCallback(() => {
    const tabList = tabListRef.current
    const shell = tabList?.parentElement
    if (!tabList || !shell) return
    const overflow = tabList.scrollWidth > shell.clientWidth
    const left = overflow && tabList.scrollLeft > 0
    const right = overflow && tabList.scrollLeft + tabList.clientWidth < tabList.scrollWidth - 1
    setTabScroll(previous => previous.overflow === overflow && previous.left === left && previous.right === right
      ? previous
      : { overflow, left, right })
  }, [])
  const scrollTabs = (distance: number) => {
    tabListRef.current?.scrollBy({ left: distance, behavior: 'instant' })
    updateTabScroll()
  }
  const scrollContainer = () => optionListRef.current ?? menuRef.current
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuId = useId()
  const visibleOptions = search?.options ?? options
  const sections = useMemo(() => {
    const groups: { group?: CustomSelectGroup; options: CustomSelectOption[] }[] = []
    for (const option of visibleOptions) {
      const last = groups.at(-1)
      if (last && last.group?.id === option.group?.id) last.options.push(option)
      else groups.push({ group: option.group, options: [option] })
    }
    return groups
  }, [visibleOptions])

  const focusOption = (option?: HTMLButtonElement | null) => {
    const menu = scrollContainer()
    if (!option || !menu) return
    option.focus({ preventScroll: true })
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    const heading = option.closest('[role="group"]')?.querySelector<HTMLElement>('[data-select-group-heading]')
    const inset = (heading?.offsetHeight ?? 0)
      + (menu.querySelector<HTMLElement>('[data-select-search]')?.offsetHeight ?? 0)
      + (menu.querySelector<HTMLElement>('[role="tablist"]')?.offsetHeight ?? 0)
    if (top < menu.scrollTop + inset) menu.scrollTop = Math.max(0, top - inset)
    else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight
  }

  useEffect(() => {
    if (disabled) setIsOpen(false)
    if (!isOpen || disabled) return
    const menu = menuRef.current
    const selectedTab = menu?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    const input = menu?.querySelector('input')
    if (input) { input.focus({ preventScroll: true }); return }
    if (selectedTab) { selectedTab.focus({ preventScroll: true }); return }
    const option = menu?.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)')
      ?? menu?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')
    focusOption(option)
  }, [isOpen, disabled])

  useLayoutEffect(() => {
    const tabList = tabListRef.current
    const selectedTab = tabList?.querySelector('[aria-selected="true"]')
    if (!isOpen || !fixedHeader || !tabList || !selectedTab) return
    const tab = selectedTab.getBoundingClientRect()
    const strip = tabList.getBoundingClientRect()
    tabList.scrollLeft += Math.max(0, tab.right - strip.right) + Math.min(0, tab.left - strip.left)
    updateTabScroll()
  }, [fixedHeader, isOpen, tabs?.value, tabScroll.overflow, updateTabScroll])

  useLayoutEffect(() => {
    if (!isOpen || !fixedHeader) return
    const tabList = tabListRef.current
    const shell = tabList?.parentElement
    if (!tabList || !shell) return
    updateTabScroll()
    tabList.addEventListener('scroll', updateTabScroll, { passive: true })
    window.addEventListener('resize', updateTabScroll)
    const observer = new ResizeObserver(updateTabScroll)
    observer.observe(shell)
    observer.observe(tabList)
    for (const tab of tabList.children) observer.observe(tab)
    return () => {
      tabList.removeEventListener('scroll', updateTabScroll)
      window.removeEventListener('resize', updateTabScroll)
      observer.disconnect()
    }
  }, [fixedHeader, isOpen, tabs?.items, updateTabScroll])

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value) ?? options[0] ?? null,
    [options, value]
  )
  const highlightedOption = useMemo(
    () => visibleOptions.find((option) => option.value === highlightValue) ?? null,
    [visibleOptions, highlightValue]
  )

  // The settings flyout is portaled to <body> and positioned next to the highlighted row.
  // When it would overflow the viewport, the menu itself shifts left to make room.
  // A menu with a fixed header prefers opening the flyout to the left to keep its scrollbars in place.
  const detailRef = useRef<HTMLDivElement | null>(null)
  const menuShiftRef = useRef(0)
  const [menuShift, setMenuShift] = useState(0)
  const [detailStyle, setDetailStyle] = useState<{ left: number; top: number; width: number }>()
  const closeAndFocus = () => {
    window.clearTimeout(detailLeaveTimer.current)
    setIsOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }
  const detailContent = isOpen && renderDetail && highlightedOption ? renderDetail(highlightedOption, closeAndFocus) : null
  const showDetail = Boolean(detailContent)
  const detailLeaveTimer = useRef<number | undefined>(undefined)
  const keepDetail = () => { window.clearTimeout(detailLeaveTimer.current) }
  const scheduleDetailClose = () => {
    if (!renderDetail) return
    keepDetail()
    detailLeaveTimer.current = window.setTimeout(() => setHighlightValue(null), 120)
  }
  useEffect(() => () => { window.clearTimeout(detailLeaveTimer.current) }, [])

  useLayoutEffect(() => {
    if (!showDetail) return
    const update = () => {
      const menu = menuRef.current
      const option = menu?.querySelector<HTMLElement>('[role="option"][data-highlighted="true"]')
      if (!menu || !option) {
        setDetailStyle(undefined)
        return
      }
      // The measured rect already includes the current shift; recover the natural position.
      const menuRect = menu.getBoundingClientRect()
      const naturalRight = menuRect.right + menuShiftRef.current
      const naturalLeft = menuRect.left + menuShiftRef.current
      const width = Math.min(DETAIL_WIDTH, Math.max(176, window.innerWidth - menuRect.width - DETAIL_GAP - 16), window.innerWidth - 16)
      const openDetailOnLeft = fixedHeader
        && window.innerWidth - naturalRight < width + DETAIL_GAP + 8
        && naturalLeft >= width + DETAIL_GAP + 8
      const shift = openDetailOnLeft ? 0 : Math.max(0, Math.min(naturalRight + DETAIL_GAP + width + 8 - window.innerWidth, naturalLeft - 8))
      menuShiftRef.current = shift
      setMenuShift(shift)
      const row = option.getBoundingClientRect()
      const next = {
        width,
        left: openDetailOnLeft ? naturalLeft - width - DETAIL_GAP : Math.max(8, Math.min(naturalRight - shift + DETAIL_GAP, window.innerWidth - width - 8)),
        top: row.top,
      }
      setDetailStyle(previous => previous && previous.left === next.left && previous.top === next.top && previous.width === next.width ? previous : next)
    }
    update()
    const menu = scrollContainer()
    menu?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      menu?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  })

  useEffect(() => {
    if (!isOpen) return

    const isEventInsideRoot = (eventTarget: EventTarget | null, event?: Event) => {
      const root = rootRef.current
      if (!root) return false
      if (eventTarget instanceof Node && detailRef.current?.contains(eventTarget)) return true

      if (event && typeof (event as Event & { composedPath?: () => EventTarget[] }).composedPath === 'function') {
        return (event as Event & { composedPath: () => EventTarget[] }).composedPath().includes(root)
      }

      return eventTarget instanceof Node ? root.contains(eventTarget) : false
    }

    const handlePointerDown = (event: MouseEvent | PointerEvent | TouchEvent) => {
      if (!isEventInsideRoot(event.target, event)) {
        setIsOpen(false)
      }
    }

    const handleFocusIn = (event: FocusEvent) => {
      if (!isEventInsideRoot(event.target, event)) {
        setIsOpen(false)
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && isEventInsideRoot(event.target, event)) {
        event.preventDefault()
        event.stopPropagation()
        setIsOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
      }
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('mousedown', handlePointerDown, true)
    window.addEventListener('touchstart', handlePointerDown, true)
    document.addEventListener('focusin', handleFocusIn, true)
    window.addEventListener('keydown', handleKeyDown, true)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('mousedown', handlePointerDown, true)
      window.removeEventListener('touchstart', handlePointerDown, true)
      document.removeEventListener('focusin', handleFocusIn, true)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [isOpen])

  useLayoutEffect(() => {
    if (!isOpen) return

    const updatePlacement = () => {
      const root = rootRef.current
      const menu = menuRef.current
      if (!root || !menu) return

      const rootRect = root.getBoundingClientRect()
      let top = 0, bottom = window.innerHeight
      for (let parent = root.parentElement; parent; parent = parent.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) continue
        const bounds = parent.getBoundingClientRect()
        top = Math.max(top, bounds.top)
        bottom = Math.min(bottom, bounds.bottom)
      }
      const spaceBelow = Math.max(0, bottom - rootRect.bottom - 8)
      const spaceAbove = Math.max(0, rootRect.top - top - 8)
      const list = optionListRef.current
      const listOverflow = list ? list.scrollHeight - list.clientHeight : 0
      const desiredHeight = Math.min(menu.scrollHeight + listOverflow, 360, window.innerHeight * .6)
      const above = spaceBelow < desiredHeight && spaceAbove > spaceBelow
      setMenuPlacement(above ? 'above' : 'below')
      setMenuMaxHeight(Math.min(desiredHeight, above ? spaceAbove : spaceBelow))
    }

    updatePlacement()
    window.addEventListener('resize', updatePlacement)
    window.addEventListener('scroll', updatePlacement, true)

    return () => {
      window.removeEventListener('resize', updatePlacement)
      window.removeEventListener('scroll', updatePlacement, true)
    }
  }, [isOpen, visibleOptions, tabs?.value, Boolean(search?.empty)])

  const changeTab = (nextValue: string) => {
    tabs?.onChange(nextValue)
    setHighlightValue(null)
    const list = scrollContainer()
    if (list) list.scrollTop = 0
  }

  const handleSelect = (nextValue: string) => {
    closeAndFocus()
    void onChange(nextValue)
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.root} ${isOpen ? styles.rootOpen : ''} ${rootClassName ?? ''}`.trim()}
      data-size={size}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`${styles.trigger} ${triggerClassName ?? ''}`.trim()}
        onClick={() => {
          if (!disabled) {
            if (isOpen) setIsOpen(false)
            else open()
          }
        }}
        disabled={disabled}
        title={title ?? selectedOption?.label}
        aria-haspopup={search || tabs ? 'dialog' : 'listbox'}
        aria-label={ariaLabel}
        aria-controls={isOpen ? menuId : undefined}
        aria-expanded={isOpen}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            open()
          }
        }}
      >
        {selectedOption && renderValue ? renderValue(selectedOption) : <span className={styles.label}>{selectedOption?.label ?? ''}</span>}
        <svg className={styles.chevron} viewBox="0 0 10 6" fill="none" aria-hidden="true">
          <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {isOpen && !disabled && (
        <div
          ref={menuRef}
          className={`${styles.menu} ${menuPlacement === 'above' ? styles.menuAbove : ''} ${menuClassName ?? ''}`.trim()}
          data-fixed-header={fixedHeader || undefined}
          role={search || tabs ? 'dialog' : 'listbox'}
          id={menuId}
          aria-label={ariaLabel ?? title}
          style={{ maxHeight: menuMaxHeight, transform: menuShift ? `translateX(-${menuShift}px)` : undefined }}
          onMouseEnter={keepDetail}
          onMouseLeave={scheduleDetailClose}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'tab') {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                menuRef.current?.querySelector('input')?.focus({ preventScroll: true })
              }
              return
            }
            if (event.key === 'ArrowRight' && showDetail && event.target instanceof HTMLElement && event.target.getAttribute('role') === 'option') {
              event.preventDefault()
              detailRef.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus()
              return
            }
            if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') return
            const inSearch = event.target instanceof HTMLInputElement
            if (inSearch && event.key === 'Enter') {
              event.preventDefault()
              if (!search?.empty) menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')?.click()
              return
            }
            if (inSearch && !['ArrowDown', 'ArrowUp'].includes(event.key)) return
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])
            const index = items.indexOf(document.activeElement as HTMLButtonElement)
            if (inSearch) {
              focusOption(event.key === 'ArrowDown' ? items[0] : items.at(-1))
              return
            }
            if (search && event.key === 'ArrowUp' && index === 0) {
              menuRef.current?.querySelector('input')?.focus()
              return
            }
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
            focusOption(items[next])
          }}
        >
          {tabs && <div className={styles.tabsShell}>
            {fixedHeader && tabScroll.overflow && <button
              type="button"
              className={styles.tabsArrow}
              aria-label="向左滚动配置"
              disabled={!tabScroll.left}
              onClick={() => scrollTabs(-144)}
            ><AppIcon name="chevronRight" size={22} /></button>}
            <div ref={tabListRef} className={styles.tabs} role="tablist" aria-label={ariaLabel} tabIndex={fixedHeader ? -1 : undefined}>
            {tabs.items.map((tab, index) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                id={`${menuId}-tab-${tab.value}`}
                aria-controls={tab.value === tabs.value ? `${menuId}-panel` : undefined}
                aria-selected={tab.value === tabs.value}
                tabIndex={tab.value === tabs.value ? 0 : -1}
                title={tab.label}
                onClick={() => changeTab(tab.value)}
                onKeyDown={event => {
                  const last = tabs.items.length - 1
                  const destinations: Record<string, number> = { ArrowLeft: index === 0 ? last : index - 1, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }
                  const next = destinations[event.key]
                  if (next === undefined) return
                  event.preventDefault()
                  changeTab(tabs.items[next].value)
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus({ preventScroll: fixedHeader })
                }}
              >{tab.label}</button>
            ))}
            </div>
            {fixedHeader && tabScroll.overflow && <button
              type="button"
              className={styles.tabsArrow}
              aria-label="向右滚动配置"
              disabled={!tabScroll.right}
              onClick={() => scrollTabs(144)}
            ><AppIcon name="chevronRight" size={22} /></button>}
          </div>}
          <div
            className={tabs ? styles.tabPanel : undefined}
            role={tabs ? 'tabpanel' : undefined}
            id={tabs ? `${menuId}-panel` : undefined}
            aria-labelledby={tabs ? `${menuId}-tab-${tabs.value}` : undefined}
          >
          {search && <div
            className={styles.search}
            data-select-search
            onFocus={() => setHighlightValue(null)}
            onChange={() => {
              setHighlightValue(null)
              const list = scrollContainer()
              if (list) list.scrollTop = 0
            }}
          >{search.field}</div>}
          {menuHeading && <div className={styles.menuHeading} aria-hidden="true">{menuHeading}</div>}
          {search?.empty}
          <div
            ref={fixedHeader ? optionListRef : undefined}
            className={fixedHeader ? styles.optionList : undefined}
            role={search || tabs ? 'listbox' : undefined}
            aria-label={search || tabs ? ariaLabel : undefined}
            tabIndex={fixedHeader ? -1 : undefined}
          >
            {sections.map((section, index) => <div key={section.group?.id ?? `ungrouped-${index}`} role={section.group ? 'group' : undefined} aria-label={section.group?.label}>
              {section.group && <div className={styles.groupHeading} data-select-group-heading aria-hidden="true">
                {section.group.icon && <span className={styles.groupIcon}>{section.group.icon}</span>}
                <span className={styles.groupCopy}><span>{section.group.label}</span>{section.group.description && <small>{section.group.description}</small>}</span>
                <span className={styles.groupCount}>{section.options.length}</span>
              </div>}
            {section.options.map((option) => {
              const isSelected = option.value === value
              const isHighlighted = option.value === highlightValue
              return (
                <button
                  key={`${option.value}-${option.label}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={isSelected}
                  title={option.label}
                  disabled={option.disabled}
                  data-highlighted={isHighlighted || undefined}
                  className={`${styles.option} ${optionClassName ?? ''} ${isSelected ? styles.optionSelected : ''} ${isHighlighted ? styles.optionHighlighted : ''}`.trim()}
                  onMouseEnter={() => setHighlightValue(option.value)}
                  onFocus={() => setHighlightValue(option.value)}
                  onMouseDown={(event) => event.preventDefault()}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      handleSelect(option.value)
                    }
                  }}
                  onClick={() => handleSelect(option.value)}
                >
                  <span className={styles.optionContent}>
                    {renderOption ? renderOption(option, isSelected) : <span className={styles.optionLabel}>{option.label}</span>}
                  </span>
                  <span className={styles.optionCheck} aria-hidden="true">
                    {isSelected && <AppIcon name="check" size={14} />}
                  </span>
                </button>
              )
            })}
            </div>)}
          </div>
          </div>
        </div>
      )}

      {showDetail && detailStyle && createPortal(
        <div
          ref={detailRef}
          className={styles.detailFlyout}
          style={{
            left: detailStyle.left,
            width: detailStyle.width,
            transform: `translateY(clamp(8px, ${detailStyle.top}px, calc(100vh - 100% - 8px)))`,
          }}
          role="group"
          aria-label={detailLabel}
          onMouseEnter={keepDetail}
          onMouseLeave={scheduleDetailClose}
          onMouseDown={event => event.preventDefault()}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft') return
            event.preventDefault()
            menuRef.current?.querySelector<HTMLElement>('[role="option"][data-highlighted="true"]')?.focus({ preventScroll: true })
          }}
        >{detailContent}</div>,
        document.body
      )}
    </div>
  )
}

export default CustomSelect
