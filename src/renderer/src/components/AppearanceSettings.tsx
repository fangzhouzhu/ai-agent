import { useState, type CSSProperties } from 'react'
import {
  ACCENT_COLORS, CHAT_FONT_SIZES, CHAT_LINE_SPACING, DEFAULT_APPEARANCE, FONT_FAMILIES,
  getAppearance, updateAppearance, type AppearancePreferences,
} from '../appearance'
import AppIcon from './AppIcon'
import CustomSelect from './CustomSelect'
import styles from './AppearanceSettings.module.css'

const colorModes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const

const palettes = [
  { value: 'default', label: '经典', sample: '#e9eff5', detail: '#677b90' },
  { value: 'graphite', label: '石墨', sample: '#e4e4e8', detail: '#535358' },
  { value: 'linen', label: '亚麻', sample: '#f4e5d1', detail: '#9a7256' },
] as const

const fontOptions = Object.entries(FONT_FAMILIES).map(([value, label]) => ({ value, label }))
const fontSizeOptions = CHAT_FONT_SIZES.map(size => ({ value: String(size), label: `${size} px${size === 14 ? '（默认）' : ''}` }))
const lineSpacingOptions = Object.entries(CHAT_LINE_SPACING).map(([value, { label }]) => ({ value, label }))

function AppearanceSwitch({ id, label, description, checked, onChange }: {
  id: string
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className={styles.row}>
      <div>
        <label htmlFor={id}>{label}</label>
        <p id={`${id}-description`}>{description}</p>
      </div>
      <label className={styles.switch}>
        <input id={id} type="checkbox" role="switch" aria-describedby={`${id}-description`} checked={checked} onChange={event => onChange(event.target.checked)} />
        <span aria-hidden="true" />
      </label>
    </div>
  )
}

export default function AppearanceSettings() {
  const [preferences, setPreferences] = useState(getAppearance)
  const [notice, setNotice] = useState('')
  const isDefault = Object.entries(DEFAULT_APPEARANCE).every(([key, value]) => preferences[key as keyof AppearancePreferences] === value)

  function update(patch: Partial<AppearancePreferences>) {
    setPreferences(updateAppearance(patch))
    setNotice('')
  }

  return (
    <section className={styles.page} aria-labelledby="appearance-heading">
      <header className={styles.heading}>
        <div>
          <h2 id="appearance-heading">外观</h2>
          <p>更改即时生效，并保存在本机。</p>
        </div>
        <button type="button" className={styles.reset} disabled={isDefault} onClick={() => {
          update(DEFAULT_APPEARANCE)
          setNotice('已恢复默认外观')
        }}>
          <AppIcon name="refresh" size={15} /> 恢复默认
        </button>
      </header>
      <p className={styles.visuallyHidden} role="status">{notice}</p>

      <div className={styles.layout}>
        <div className={styles.controls}>
          <section className={styles.panel} aria-labelledby="appearance-color-heading">
            <h3 id="appearance-color-heading">颜色与主题</h3>
            <fieldset className={styles.fieldset}>
              <legend>颜色模式</legend>
              <div className={styles.modeChoices}>
                {colorModes.map(mode => (
                  <label key={mode.value} className={styles.modeChoice}>
                    <input type="radio" name="appearance-mode" value={mode.value} checked={preferences.theme === mode.value} onChange={() => update({ theme: mode.value })} />
                    <span className={styles.modeCard}>
                      <span className={styles.modeArt} data-mode={mode.value} aria-hidden="true">
                        <span className={styles.mockRail} />
                        <span className={styles.mockText}><i /><i /><i /></span>
                      </span>
                      <span className={styles.modeCaption}>{mode.label}<AppIcon name="check" size={15} className={styles.modeCheck} /></span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className={styles.fieldset}>
              <legend>主题预设</legend>
              <div className={styles.choices}>
                {palettes.map(palette => (
                  <label key={palette.value} className={styles.choice}>
                    <input type="radio" name="appearance-palette" value={palette.value} checked={preferences.palette === palette.value} onChange={() => update({ palette: palette.value })} />
                    <span className={styles.preset}>
                      <span className={styles.paletteSample} aria-hidden="true" style={{ '--sample-paper': palette.sample, '--sample-ink': palette.detail } as CSSProperties} />
                      {palette.label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className={styles.fieldset}>
              <legend>强调色</legend>
              <div className={styles.choices}>
                {Object.entries(ACCENT_COLORS).map(([key, color]) => {
                  const value = key as AppearancePreferences['accent']
                  return (
                    <label key={value} className={styles.choice} title={color.label}>
                      <input type="radio" name="appearance-accent" value={value} aria-label={color.label} checked={preferences.accent === value} onChange={() => update({ accent: value })} />
                      <span className={styles.swatch} style={{ '--swatch': `light-dark(${color.light}, ${color.dark})` } as CSSProperties}>
                        <AppIcon name="check" size={15} />
                      </span>
                    </label>
                  )
                })}
                <span className={styles.accentName} aria-hidden="true">{ACCENT_COLORS[preferences.accent].label}</span>
              </div>
            </fieldset>
          </section>

          <section className={styles.panel} aria-labelledby="appearance-reading-heading">
            <h3 id="appearance-reading-heading">文字与布局</h3>
            <div className={styles.row}>
              <div><label htmlFor="appearance-font">应用字体</label><p>用于菜单、控件和聊天文字</p></div>
              <CustomSelect id="appearance-font" ariaLabel="应用字体" rootClassName={styles.select}
                value={preferences.font} options={fontOptions}
                onChange={font => update({ font: font as AppearancePreferences['font'] })} />
            </div>
            <div className={styles.row}>
              <label htmlFor="appearance-font-size">聊天字号</label>
              <CustomSelect id="appearance-font-size" ariaLabel="聊天字号" rootClassName={styles.select}
                value={String(preferences.fontSize)} options={fontSizeOptions}
                onChange={value => update({ fontSize: Number(value) })} />
            </div>
            <div className={styles.row}>
              <label htmlFor="appearance-line-spacing">消息行距</label>
              <CustomSelect id="appearance-line-spacing" ariaLabel="消息行距" rootClassName={styles.select}
                value={preferences.lineSpacing} options={lineSpacingOptions}
                onChange={lineSpacing => update({ lineSpacing: lineSpacing as AppearancePreferences['lineSpacing'] })} />
            </div>
            <AppearanceSwitch id="appearance-wrap-code" label="代码自动换行" description="长代码在聊天区内折行，复制时保留原格式" checked={preferences.wrapCode} onChange={wrapCode => update({ wrapCode })} />
            <AppearanceSwitch id="appearance-compact" label="紧凑布局" description="缩小聊天消息和侧栏列表的间距" checked={preferences.compact} onChange={compact => update({ compact })} />
            <AppearanceSwitch id="appearance-motion" label="减少动态效果" description="减少界面动画和聊天滚动动效" checked={preferences.reduceMotion} onChange={reduceMotion => update({ reduceMotion })} />
          </section>
        </div>

        <section className={styles.preview} aria-labelledby="appearance-preview-heading">
          <header className={styles.previewHeader}>
            <h3 id="appearance-preview-heading">实时预览</h3>
            <span>{preferences.fontSize} px</span>
          </header>
          <div className={styles.previewWindow}>
            <div className={styles.previewTitle}><AppIcon name="chat" size={16} /> 对话示例</div>
            <div className={styles.previewMessages} data-compact={preferences.compact}>
              <p className={styles.previewUser}>帮我整理今天的安排。</p>
              <p>上午处理待办，下午留一段时间阅读和整理笔记。</p>
            </div>
            <div className={styles.previewComposer} aria-hidden="true">
              <span>输入消息…</span><span className={styles.previewSend}><AppIcon name="send" size={15} /></span>
            </div>
          </div>
        </section>
      </div>
    </section>
  )
}
