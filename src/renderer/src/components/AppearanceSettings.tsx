import { palettes } from '../palette'
import { WINDOW_PALETTES, type AppearancePalette } from '../../../shared/appearance'
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import {
  ACCENT_COLORS, FONT_SIZE_LIMITS, CHAT_LINE_SPACING, DEFAULT_APPEARANCE, FONT_FAMILIES,
  appearanceColors, appearanceSaved, getAppearance, isHexColor, systemTheme, updateAppearance, type AppearancePreferences,
} from '../appearance'
import AppIcon from './AppIcon'
import { FormInput, FormNumberInput, PrimaryButton } from './FormField'
import CustomSelect from './CustomSelect'
import styles from './AppearanceSettings.module.css'

const colorModes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const

const paletteKeys = Object.keys(palettes) as AppearancePalette[]
const accents = ['theme', 'slate', 'teal', 'violet', 'amber'] as const

const fontOptions = Object.entries(FONT_FAMILIES).map(([value, label]) => ({ value, label }))
const sizeFields = [
  { key: 'uiFontSize', label: '界面字号', description: '调整菜单、导航和控件的字号' },
  { key: 'fontSize', label: '内容字号', description: '调整聊天和页面正文的基础字号' },
  { key: 'codeFontSize', label: '代码字号', description: '调整聊天和差异视图中代码的基础字号' },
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
        <p id={id + '-hint'}>{field.description}（{min}–{max} px）</p>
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
          onKeyDown={event => {
            if (event.key === 'Escape') setDraft(null)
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
  { label: '浓墨', light: '#111111', dark: '#FFFFFF' },
  { label: '柔灰', light: '#525657', dark: '#C1C5CA' },
  { label: '靛蓝', light: '#304665', dark: '#C5D8F4' },
  { label: '松绿', light: '#275048', dark: '#BCE2D5' },
  { label: '暖棕', light: '#594237', dark: '#EAD2BF' },
]

function renderColor({ label, value }: { label: string; value: string }) {
  return (
    <span className={styles.colorOption}>
      <span className={styles.colorDot} style={{ backgroundColor: isHexColor(value) ? value : undefined }} />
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
      <label htmlFor={id}>{label}</label>
      <div className={styles.colorField}>
        <input type="color" aria-label={`选择${label}`} value={value}
          onChange={event => { setDraft(null); onChange(event.target.value.toUpperCase()) }} />
        <FormInput type="text" id={id} aria-label={`自定义${label}`} value={draft ?? value} spellCheck={false}
          aria-invalid={invalid} aria-describedby={invalid ? id + '-error' : undefined}
          onChange={event => {
            const color = event.target.value
            setDraft(color)
            if (isHexColor(color)) onChange(color.toUpperCase())
          }}
          onBlur={() => { if (!invalid) setDraft(null) }}
          onKeyDown={event => {
            if (event.key === 'Escape') setDraft(null)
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
  const [sent, setSent] = useState(false)
  const [undo, setUndo] = useState<AppearancePreferences | null>(null)
  const [failed, setFailed] = useState(!appearanceSaved())
  const [revision, setRevision] = useState(0)
  const systemDark = useSyncExternalStore(subscribeTheme, () => systemTheme.matches)
  const dark = preferences.theme === 'system' ? systemDark : preferences.theme === 'dark'
  const mode = dark ? 'dark' : 'light'
  const accent = dark ? 'darkAccent' : 'lightAccent'
  const customAccent = preferences[accent]
  const foreground = dark ? 'darkForeground' : 'lightForeground'
  const accentKey = `${mode}AccentSource` as const
  const foregroundKey = `${mode}ForegroundSource` as const
  const source = preferences[accentKey]
  const base = palettes[preferences.palette][mode]
  const effective = appearanceColors(preferences, mode)
  const options: AppearancePreferences['lightAccentSource'][] = [...accents]
  if (source !== 'custom' && !options.includes(source)) options.push(source)
  if (customAccent) options.push('custom')
  const foregroundOptions = [
    { label: '跟随主题', value: 'theme' },
    ...foregroundPresets.map(preset => ({ label: preset.label, value: preset[mode] })),
    { label: '自定义', value: 'custom' },
  ]
  function colorOption(option: { label: string; value: string }) {
    const value = option.value === 'theme' ? base.body : option.value === 'custom' ? preferences[foreground] : option.value
    return renderColor({ ...option, value })
  }
  const isDefault = Object.entries(DEFAULT_APPEARANCE).every(([key, value]) => preferences[key as keyof AppearancePreferences] === value)

  function update(patch: Partial<AppearancePreferences>) {
    setPreferences(updateAppearance(patch))
    setFailed(!appearanceSaved())
    setUndo(null)
  }

  const restoreFocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (restoreFocus.current) document.getElementById(restoreFocus.current)?.focus()
    restoreFocus.current = null
  }, [revision])

  function restore(snapshot: AppearancePreferences) {
    restoreFocus.current = snapshot === DEFAULT_APPEARANCE ? 'undo-appearance' : 'reset-appearance'
    update(snapshot)
    setRevision(value => value + 1)
  }

  return (
    <section className={styles.page} aria-labelledby="appearance-heading">
      <header className={styles.heading}>
        <div>
          <h2 id="appearance-heading">外观</h2>
          <p>更改即时生效，保存在本机。恢复默认会重置颜色、字体、布局和动效。</p>
        </div>
        <button id="reset-appearance" type="button" className={styles.reset} disabled={isDefault} onClick={() => {
          restore(DEFAULT_APPEARANCE)
          setUndo(preferences)
        }}>
          <AppIcon name="refresh" size={15} /> 恢复默认外观
        </button>
      </header>
      <div role="status">
        {undo && <p className={styles.notice}>已恢复默认外观，可在下次更改前撤销。
          <button id="undo-appearance" className={styles.reset} onClick={() => restore(undo)}>撤销</button></p>}
        {failed && <p className={styles.notice}>未能保存到本机，更改仅在本次会话生效。
          <button className={styles.reset} onClick={() => { updateAppearance({}); setFailed(!appearanceSaved()) }}>重试</button></p>}
      </div>

      <div className={styles.layout}>
        <div className={styles.controls} key={revision}>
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
              <div className={styles.paletteGrid}>
                {paletteKeys.map(key => {
                  const sample = palettes[key][mode]
                  return (
                    <label key={key} className={styles.choice}>
                      <input type="radio" name="appearance-palette" value={key} checked={preferences.palette === key}
                        onChange={() => update({ palette: key })} />
                      <span className={styles.preset}>
                        <span className={styles.paletteSample} aria-hidden="true" style={{
                          background: sample.page, color: sample.body, borderColor: sample.border,
                          '--rail': dark ? sample.card : WINDOW_PALETTES[key][mode], '--sample': sample.accent,
                        } as CSSProperties}><i /><i /><i /></span>
                        <span className={styles.modeCaption}>{palettes[key].label}<AppIcon name="check" size={15} className={styles.modeCheck} /></span>
                      </span>
                    </label>
                  )
                })}
              </div>
              <p className={styles.hint}>主题决定底色和默认配色。以下颜色只覆盖当前{dark ? '深色' : '浅色'}模式，切换主题时保留。</p>
            </fieldset>
            <fieldset className={styles.fieldset}>
              <legend>强调色 · 按钮、选中项与焦点</legend>
              <div className={styles.choices}>
                {options.map(key => {
                  const label = key === 'theme' ? '跟随主题' : key === 'custom' ? '自定义'
                    : key === 'default' && dark ? '白色' : ACCENT_COLORS[key].label
                  const color = key === 'theme' ? base.accent : key === 'custom' ? customAccent : ACCENT_COLORS[key][mode]
                  return (
                    <label key={key} className={styles.choice} title={label}>
                      <input type="radio" name="appearance-accent" value={key} aria-label={label}
                        checked={source === key} onChange={() => update({ [accentKey]: key })} />
                      <span className={styles.swatch} style={{ '--swatch': color } as CSSProperties}>
                        {key === 'theme' && label}
                        <AppIcon name="check" size={14} className={styles.modeCheck} />
                      </span>
                    </label>
                  )
                })}
                {source !== 'theme' && <span className={styles.hint}>{source === 'custom' ? '自定义' :
                  source === 'default' && dark ? '白色' : ACCENT_COLORS[source].label}</span>}
              </div>
            </fieldset>
            <div className={`${styles.row} ${styles.foregroundRow}`}>
              <div><label htmlFor="appearance-foreground-preset">前景色</label><p>用于界面和正文文字</p></div>
              <CustomSelect id="appearance-foreground-preset" ariaLabel="前景色预设"
                rootClassName={styles.foregroundSelect} options={foregroundOptions} value={preferences[foregroundKey]}
                renderValue={colorOption} renderOption={colorOption} onChange={value => update({ [foregroundKey]: value })} />
            </div>
            <details className={styles.advanced}>
              <summary>高级颜色设置 · {dark ? '深色' : '浅色'}</summary>
              <p className={styles.hint}>输入完整 HEX 即启用。切换预设后，选“自定义”可恢复保存的颜色。</p>
              <div className={styles.colorRow}>
                <ColorField key={accent} id="appearance-accent" label="强调色"
                  value={customAccent ?? effective.accent}
                  onChange={color => update({ [accent]: color, [accentKey]: 'custom' })} />
                <ColorField key={foreground} id="appearance-foreground" label="前景色" value={preferences[foreground]}
                  onChange={color => update({ [foreground]: color, [foregroundKey]: 'custom' })} />
              </div>
            </details>
            <AppearanceSwitch id="appearance-contrast" label="高对比度" description="增强文字、控件边界、选中和焦点状态，保留原始配色。"
              checked={preferences.highContrast} onChange={highContrast => update({ highContrast })} />
            {effective.adjusted && <p role="status" className={styles.hint}>为保证对比度，当前显示强调色 {effective.accent}、前景色 {effective.body}。原值已保留。</p>}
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
            <AppearanceSwitch id="appearance-motion" label="减少动态效果" description="减少动画和聊天滚动动效。系统开启时始终生效。" checked={preferences.reduceMotion} onChange={reduceMotion => update({ reduceMotion })} />
          </section>
        </div>

        <section className={styles.preview} aria-labelledby="appearance-preview-heading">
          <header className={styles.previewHeader}>
            <h3 id="appearance-preview-heading">实时预览</h3>
            <span>正文 {preferences.fontSize} px</span>
          </header>
          <div className={styles.previewWindow}>
            <div className={styles.previewTitle}><AppIcon name="chat" size={16} /> 对话示例</div>
            <div className={styles.previewBody}>
              <div className={styles.rail}><span>项目</span><strong>对话</strong><span>任务</span></div>
              <div className={styles.previewMessages} data-compact={preferences.compact}>
              <p className={styles.previewUser}>帮我整理今天的安排。</p>
              <p>上午处理待办，下午留一段时间阅读和整理笔记。</p>
              <code>const hours = 2</code>
              </div>
            </div>
            <div className={styles.previewComposer}>
              <span role="status">{sent ? '已预览发送' : '输入消息…'}</span>
              <PrimaryButton icon="send" aria-label={sent ? '重置发送示例' : '预览发送'} onClick={() => setSent(!sent)}>
                {sent ? '重置' : '发送'}
              </PrimaryButton>
            </div>
          </div>
        </section>
      </div>
    </section>
  )
}
