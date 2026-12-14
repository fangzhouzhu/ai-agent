export type AppearanceTheme = 'system' | 'light' | 'dark'
export type AppearancePreferences = { theme: AppearanceTheme; fontSize: number; compact: boolean }

export const CHAT_FONT_SIZES = Array.from({ length: 13 }, (_, index) => index + 12)
const storageKey = 'centibot-appearance'
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')

function readAppearance(): AppearancePreferences {
  let saved: { theme?: unknown; fontSize?: unknown; compact?: unknown } = {}
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}
  } catch { /* Invalid or unavailable storage falls back to defaults. */ }
  const fontSize = saved.fontSize === 'small' ? 13 : saved.fontSize === 'large' ? 17 : saved.fontSize
  return {
    theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'system',
    fontSize: typeof fontSize === 'number' && CHAT_FONT_SIZES.includes(fontSize) ? fontSize : 14,
    compact: saved.compact === true,
  }
}

let appearance = readAppearance()

export function getAppearance() {
  return appearance
}

function applyTheme() {
  const theme = appearance.theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : appearance.theme
  document.documentElement.dataset.theme = theme
  window.electronAPI?.setWindowTheme?.(theme)
}

function applyAppearance() {
  const root = document.documentElement
  root.style.setProperty('--chat-font-size', `${appearance.fontSize}px`)
  root.dataset.compact = String(appearance.compact)
  applyTheme()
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
