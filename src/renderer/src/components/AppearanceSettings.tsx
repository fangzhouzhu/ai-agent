import { useState } from 'react'
import { CHAT_FONT_SIZES, getAppearance, updateAppearance, type AppearanceTheme } from '../appearance'
import styles from './AppearanceSettings.module.css'

export default function AppearanceSettings() {
  const [preferences, setPreferences] = useState(getAppearance)

  return (
    <section className={styles.page} aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">外观</h2>
      <p className={styles.subtitle}>调整应用主题、聊天文字和界面密度，更改会立即生效并保存在本机。</p>
      <div className={styles.group}>
        <label htmlFor="appearance-theme">主题</label>
        <select id="appearance-theme" value={preferences.theme} onChange={event => setPreferences(updateAppearance({ theme: event.target.value as AppearanceTheme }))}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
        </select>
      </div>
      <div className={styles.group}>
        <label htmlFor="appearance-font-size">聊天文字大小</label>
        <select id="appearance-font-size" value={preferences.fontSize} onChange={event => setPreferences(updateAppearance({ fontSize: Number(event.target.value) }))}>
          {CHAT_FONT_SIZES.map(size => (
            <option key={size} value={size}>{size}px{size === 14 ? '（默认）' : ''}</option>
          ))}
        </select>
      </div>
      <div className={styles.group}>
        <div><label htmlFor="appearance-compact">紧凑布局</label><small>减少消息和列表周围的留白</small></div>
        <input id="appearance-compact" type="checkbox" checked={preferences.compact} onChange={event => setPreferences(updateAppearance({ compact: event.target.checked }))} />
      </div>
      <p className={styles.preview}>聊天文字预览 · {preferences.fontSize} px</p>
    </section>
  )
}
