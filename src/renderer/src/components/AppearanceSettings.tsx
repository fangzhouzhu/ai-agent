import { useState, useSyncExternalStore, type CSSProperties } from 'react'
import {
  ACCENT_COLORS, FONT_SIZE_LIMITS, CHAT_LINE_SPACING, DEFAULT_APPEARANCE, FONT_FAMILIES,
  getAppearance, isHexColor, systemTheme, updateAppearance, type AppearancePreferences,
} from '../appearance'
import AppIcon from './AppIcon'
import { FormInput, FormNumberInput } from './FormField'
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
const sizeFields = [
  { key: 'uiFontSize', label: '界面字号', description: `调整菜单、导航和控件的字号（${FONT_SIZE_LIMITS.uiFontSize.min}–${FONT_SIZE_LIMITS.uiFontSize.max} px）` },
  { key: 'fontSize', label: '内容字体大小', description: '调整聊天和页面正文的基础字号' },
  { key: 'codeFontSize', label: '代码字体大小', description: '调整聊天和差异视图中代码的基础字号' },
] as const

function FontSizeRow({ field, value, onChange }: {
  field: typeof sizeFields[number]
  value: number
  onChange: (size: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const { min, max } = FONT_SIZE_LIMITS[field.key]
  const id = 'appearance-' + field.key
  return (
    <div className={styles.row}>
      <div>
        <label htmlFor={id}>{field.label}</label>
        <p id={id + '-hint'}>{field.description}</p>
        {draft !== null && <p role="status">请输入 {min} 至 {max} 之间的整数</p>}
      </div>
      <div className={styles.sizeField}>
        <FormNumberInput id={id} aria-describedby={id + '-hint'} aria-invalid={draft !== null}
          min={min} max={max} step={1} required value={draft ?? value}
          onChange={event => {
            const input = event.currentTarget
            if (!input.validity.valid) return setDraft(input.value)
            setDraft(null)
            onChange(input.valueAsNumber)
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }} />
        <span>px</span>
      </div>
    </div>
  )
}

const lineSpacingOptions = Object.entries(CHAT_LINE_SPACING).map(([value, { label }]) => ({ value, label }))

function subscribeTheme(listener: () => void) {
  systemTheme.addEventListener('change', listener)
  return () => systemTheme.removeEventListener('change', listener)
}

const foregroundPresets = [
  { label: '默认', light: DEFAULT_APPEARANCE.lightForeground, dark: DEFAULT_APPEARANCE.darkForeground },
  { label: '高对比', light: '#111111', dark: '#FFFFFF' },
  { label: '柔灰', light: '#525657', dark: '#C1C5CA' },
  { label: '靛蓝', light: '#304665', dark: '#C5D8F4' },
  { label: '松绿', light: '#275048', dark: '#BCE2D5' },
  { label: '暖棕', light: '#594237', dark: '#EAD2BF' },
]

function renderColor({ label, value }: { label: string; value: string }) {
  return (
    <span className={styles.colorOption}>
      <span className={styles.colorDot} style={{ backgroundColor: value }} />
      {label}
    </span>
  )
}

function ColorField({ id, label, value, onChange }: {
  id: string
  label: string
  value: string
  onChange: (color: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && !isHexColor(draft)
  return (
    <div className={styles.colorEditor}>
      <div className={styles.colorField}>
        <input type="color" aria-label={`选择${label}`} value={value}
          onChange={event => onChange(event.target.value.toUpperCase())} />
        <FormInput type="text" id={id} aria-label={`自定义${label}`} value={draft ?? value} spellCheck={false}
          aria-invalid={invalid} aria-describedby={invalid ? id + '-error' : undefined}
          onChange={event => {
            const color = event.target.value
            setDraft(color)
            if (isHexColor(color)) onChange(color.toUpperCase())
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }} />
      </div>
      {invalid && <p id={id + '-error'} role="status">请输入 # 加六位十六进制色值</p>}
    </div>
  )
}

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
  const systemDark = useSyncExternalStore(subscribeTheme, () => systemTheme.matches)
  const dark = preferences.theme === 'system' ? systemDark : preferences.theme === 'dark'
  const mode = dark ? 'dark' : 'light'
  const accent = dark ? 'darkAccent' : 'lightAccent'
  const customAccent = preferences[accent]
  const foreground = dark ? 'darkForeground' : 'lightForeground'
  const foregroundColor = preferences[foreground].toUpperCase()
  const foregroundOptions = foregroundPresets.map(preset => ({ label: preset.label, value: preset[mode] }))
  if (!foregroundOptions.some(option => option.value === foregroundColor)) {
    foregroundOptions.push({ label: '自定义', value: foregroundColor })
  }
  const isDefault = Object.entries(DEFAULT_APPEARANCE).every(([key, value]) => preferences[key as keyof AppearancePreferences] === value)

  function accentLabel(key: AppearancePreferences['accent']) {
    return dark && key === 'default' ? '白色' : ACCENT_COLORS[key].label
  }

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
              <div className={styles.colorRow}>
                <div className={styles.choices}>
                  {Object.entries(ACCENT_COLORS).map(([key, color]) => {
                    const value = key as AppearancePreferences['accent']
                    return (
                      <label key={value} className={styles.choice} title={accentLabel(value)}>
                        <input type="radio" name="appearance-accent" value={value} aria-label={accentLabel(value)} checked={!customAccent && preferences.accent === value} onChange={() => update({ accent: value, [accent]: null })} />
                        <span className={styles.swatch} style={{ '--swatch': `light-dark(${color.light}, ${color.dark})` } as CSSProperties}>
                          <AppIcon name="check" size={15} />
                        </span>
                      </label>
                    )
                  })}
                  <span className={styles.accentName}>{customAccent ? '自定义' : accentLabel(preferences.accent)}</span>
                </div>
                <ColorField key={accent} id="appearance-accent" label="强调色"
                  value={customAccent ?? ACCENT_COLORS[preferences.accent][mode].toUpperCase()}
                  onChange={color => update({ [accent]: color })} />
              </div>
            </fieldset>
            <div className={`${styles.row} ${styles.foregroundRow}`}>
              <div>
                <label htmlFor="appearance-foreground-preset">前景色</label>
                <p>{dark ? '深色' : '浅色'}模式的主要文字颜色</p>
              </div>
              <div className={styles.colorRow}>
                <CustomSelect id="appearance-foreground-preset" ariaLabel="前景色预设"
                  rootClassName={styles.foregroundSelect} options={foregroundOptions} value={foregroundColor}
                  renderValue={renderColor} renderOption={renderColor}
                  onChange={color => update({ [foreground]: color })} />
                <ColorField key={foreground} id="appearance-foreground" label="前景色" value={foregroundColor}
                  onChange={color => update({ [foreground]: color })} />
              </div>
            </div>
          </section>

          <section className={styles.panel} aria-labelledby="appearance-reading-heading">
            <h3 id="appearance-reading-heading">文字与布局</h3>
            <div className={styles.row}>
              <div><label htmlFor="appearance-font">应用字体</label><p>用于菜单、控件和聊天文字</p></div>
              <CustomSelect id="appearance-font" ariaLabel="应用字体" rootClassName={styles.select}
                value={preferences.font} options={fontOptions}
                onChange={font => update({ font: font as AppearancePreferences['font'] })} />
            </div>
            {sizeFields.map(field => (
              <FontSizeRow key={field.key} field={field} value={preferences[field.key]}
                onChange={size => update({ [field.key]: size })} />
            ))}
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
            <span>正文 {preferences.fontSize} px</span>
          </header>
          <div className={styles.previewWindow}>
            <div className={styles.previewTitle}><AppIcon name="chat" size={16} /> 对话示例</div>
            <div className={styles.previewMessages} data-compact={preferences.compact}>
              <p className={styles.previewUser}>帮我整理今天的安排。</p>
              <p>上午处理待办，下午留一段时间阅读和整理笔记。</p>
              <code>const hours = 2</code>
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
