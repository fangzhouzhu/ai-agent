import { useEffect, useState } from 'react'
import styles from './AppearanceSettings.module.css'

type Theme = 'system' | 'light' | 'dark'
type FontSize = number
type Preferences = { theme: Theme; fontSize: FontSize; compact: boolean }
const STORAGE_KEY = 'centibot-appearance'
const defaults: Preferences = { theme: 'system', fontSize: 14, compact: false }

function readPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Partial<Preferences>
    return {
      theme: ['system', 'light', 'dark'].includes(value.theme ?? '') ? value.theme as Theme : defaults.theme,
      fontSize: typeof value.fontSize === 'number' && Number.isInteger(value.fontSize) && value.fontSize >= 12 && value.fontSize <= 24 ? value.fontSize : defaults.fontSize,
      compact: typeof value.compact === 'boolean' ? value.compact : defaults.compact,
    }
  } catch { return defaults }
}

export default function AppearanceSettings() {
  const [preferences, setPreferences] = useState(readPreferences)

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)) } catch { /* Preferences remain active for this session. */ }
    const root = document.documentElement
    const resolvedTheme = preferences.theme === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : preferences.theme
    root.dataset.theme = resolvedTheme
    root.dataset.fontSize = String(preferences.fontSize)
    root.style.setProperty('--chat-font-size', `${preferences.fontSize}px`)
    root.dataset.compact = String(preferences.compact)
  }, [preferences])

  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) =>
    setPreferences(current => ({ ...current, [key]: value }))

  return (
    <section className={styles.page} aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">外观</h2>
      <p className={styles.subtitle}>调整应用主题、聊天文字和界面密度，更改会立即生效并保存在本机。</p>
      <div className={styles.group}>
        <label htmlFor="appearance-theme">主题</label>
        <select id="appearance-theme" value={preferences.theme} onChange={event => update('theme', event.target.value as Theme)}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
        </select>
      </div>
      <div className={styles.group}>
        <label htmlFor="appearance-font-size">聊天文字大小</label>
        <select id="appearance-font-size" value={preferences.fontSize} onChange={event => update('fontSize', Number(event.target.value) as FontSize)}>
          {Array.from({ length: 13 }, (_, index) => index + 12).map(size => (
            <option key={size} value={size}>{size}px{size === 14 ? '（默认）' : ''}</option>
          ))}
        </select>
      </div>
      <div className={styles.group}>
        <div><label htmlFor="appearance-compact">紧凑布局</label><small>减少消息和列表周围的留白</small></div>
        <input id="appearance-compact" type="checkbox" checked={preferences.compact} onChange={event => update('compact', event.target.checked)} />
      </div>
    </section>
  )
}
