import { legacyProfile } from '../../shared/legacyProfile'
import { isAppearancePalette, WINDOW_PALETTES, type AppearancePalette } from '../../shared/appearance'

export type AppearanceTheme = 'system' | 'light' | 'dark'
export const ACCENT_COLORS = {
  default: { label: '黑色', light: '#000000', dark: '#ffffff' },
  slate: { label: '灰蓝', light: '#345f82', dark: '#a5cdee' },
  blue: { label: '海蓝', light: '#2459a6', dark: '#91beff' },
  teal: { label: '青绿', light: '#126851', dark: '#71d7b4' },
  violet: { label: '紫罗兰', light: '#6743a4', dark: '#cab2ff' },
  amber: { label: '琥珀', light: '#884b16', dark: '#f1bd7a' },
} as const

export const FONT_FAMILIES = {
  system: '系统字体',
  yahei: '微软雅黑',
  noto: 'Noto Sans SC',
  serif: '衬线字体',
  kai: '楷体',
  mono: '等宽字体',
} as const

export const CHAT_LINE_SPACING = {
  narrow: { label: '紧凑', height: 1.55 },
  standard: { label: '标准', height: 1.8 },
  relaxed: { label: '宽松', height: 2.05 },
} as const

export type AppearancePreferences = {
  theme: AppearanceTheme
  palette: AppearancePalette
  accent: keyof typeof ACCENT_COLORS
  font: keyof typeof FONT_FAMILIES
  lightAccent: string | null
  darkAccent: string | null
  lightForeground: string
  darkForeground: string
  uiFontSize: number
  fontSize: number
  codeFontSize: number
  lineSpacing: keyof typeof CHAT_LINE_SPACING
  wrapCode: boolean
  compact: boolean
  reduceMotion: boolean
}

export const DEFAULT_APPEARANCE: Readonly<AppearancePreferences> = {
  theme: 'system',
  palette: 'default',
  accent: 'default',
  font: 'system',
  lightAccent: null,
  darkAccent: null,
  lightForeground: '#3D3D3D',
  darkForeground: '#E5E8EC',
  uiFontSize: 14,
  fontSize: 14,
  codeFontSize: 12,
  lineSpacing: 'standard',
  wrapCode: false,
  compact: false,
  reduceMotion: false,
}

export const FONT_SIZE_LIMITS = {
  uiFontSize: { min: 12, max: 16 },
  fontSize: { min: 12, max: 24 },
  codeFontSize: { min: 10, max: 24 },
} as const

function readSize(key: keyof typeof FONT_SIZE_LIMITS, value: unknown) {
  const { min, max } = FONT_SIZE_LIMITS[key]
  // Keep the largest available size for users of the former 17–20 px range.
  if (key === 'uiFontSize' && typeof value === 'number' && Number.isInteger(value) && value > max && value <= 20) return max
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value : DEFAULT_APPEARANCE[key]
}

const storageKey = 'sage-appearance'
export const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

function hasOption<T extends object>(options: T, value: unknown): value is keyof T {
  return typeof value === 'string' && Object.hasOwn(options, value)
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

function readAppearance(): AppearancePreferences {
  let saved: Partial<Record<keyof AppearancePreferences, unknown>> = {}
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}
  } catch { /* Invalid or unavailable storage falls back to defaults. */ }
  const fontSize = saved.fontSize === 'small' ? 13 : saved.fontSize === 'large' ? 17 : saved.fontSize
  return {
    theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : DEFAULT_APPEARANCE.theme,
    palette: isAppearancePalette(saved.palette) ? saved.palette : DEFAULT_APPEARANCE.palette,
    accent: hasOption(ACCENT_COLORS, saved.accent) ? saved.accent : DEFAULT_APPEARANCE.accent,
    font: hasOption(FONT_FAMILIES, saved.font) ? saved.font : DEFAULT_APPEARANCE.font,
    lightAccent: isHexColor(saved.lightAccent) ? saved.lightAccent : null,
    darkAccent: isHexColor(saved.darkAccent) ? saved.darkAccent : null,
    lightForeground: isHexColor(saved.lightForeground) ? saved.lightForeground : DEFAULT_APPEARANCE.lightForeground,
    darkForeground: isHexColor(saved.darkForeground) ? saved.darkForeground : DEFAULT_APPEARANCE.darkForeground,
    uiFontSize: readSize('uiFontSize', saved.uiFontSize),
    fontSize: readSize('fontSize', fontSize),
    codeFontSize: readSize('codeFontSize', saved.codeFontSize),
    lineSpacing: hasOption(CHAT_LINE_SPACING, saved.lineSpacing) ? saved.lineSpacing : DEFAULT_APPEARANCE.lineSpacing,
    wrapCode: saved.wrapCode === true,
    compact: saved.compact === true,
    reduceMotion: saved.reduceMotion === true,
  }
}

// Run before the first render so pinned items and layout survive the upgrade.
try {
  for (const suffix of ['appearance', 'panel-left', 'panel-right', 'sidebar-collapsed',
    'pinned-projects', 'pinned-conversations', 'projects-expanded', 'project-expanded']) {
    const previous = localStorage.getItem(legacyProfile + '-' + suffix)
    const key = 'sage-' + suffix
    if (previous !== null && localStorage.getItem(key) === null) localStorage.setItem(key, previous)
  }
} catch { /* Storage can be unavailable. */ }
let appearance = readAppearance()

export function getAppearance() {
  return appearance
}

// Choose the higher-contrast ink using WCAG relative luminance.
function accentInk(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#FFFFFF'
}

function applyTheme() {
  const theme = appearance.theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : appearance.theme
  const root = document.documentElement
  const windowPaletteChanged = root.dataset.theme !== theme || root.dataset.palette !== appearance.palette
  root.dataset.theme = theme
  root.dataset.palette = appearance.palette
  root.style.setProperty('--title-bar-background', WINDOW_PALETTES[appearance.palette][theme])
  root.style.setProperty('--ui-color-body', theme === 'dark' ? appearance.darkForeground : appearance.lightForeground)
  const custom = theme === 'dark' ? appearance.darkAccent : appearance.lightAccent
  root.style.setProperty('--appearance-accent', custom ?? ACCENT_COLORS[appearance.accent][theme])
  if (custom) root.style.setProperty('--ui-accent-on', accentInk(custom))
  else root.style.removeProperty('--ui-accent-on')
  if (windowPaletteChanged) window.electronAPI?.setWindowTheme?.(theme, appearance.palette)
}

function applyAppearance() {
  const root = document.documentElement
  root.style.setProperty('--ui-font-size', `${appearance.uiFontSize}px`)
  root.style.setProperty('--code-font-size', `${appearance.codeFontSize}px`)
  root.style.setProperty('--chat-font-size', `${appearance.fontSize}px`)
  root.style.setProperty('--chat-line-height', String(CHAT_LINE_SPACING[appearance.lineSpacing].height))
  root.dataset.wrapCode = String(appearance.wrapCode)
  root.dataset.compact = String(appearance.compact)
  root.dataset.font = appearance.font
  root.dataset.reduceMotion = String(appearance.reduceMotion)
  applyTheme()
}

export function prefersReducedMotion() {
  return appearance.reduceMotion || systemMotion.matches
}

export function initializeAppearance() {
  applyAppearance()
  systemTheme.addEventListener('change', () => {
    if (appearance.theme === 'system') applyTheme()
  })
}

export function updateAppearance(patch: Partial<AppearancePreferences>) {
  appearance = { ...appearance, ...patch }
  applyAppearance()
  try {
    localStorage.setItem(storageKey, JSON.stringify(appearance))
  } catch { /* Keep the preference active for this session. */ }
  return appearance
}
