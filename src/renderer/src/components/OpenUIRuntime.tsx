import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { z } from 'zod/v4'
import { Renderer, defineComponent, parseStructuredRules, useFormValidation, useStateField, useIsStreaming, type ActionEvent, type OpenUIError } from '@openuidev/react-lang'
import { openuiLibrary, ThemeProvider, CHART_PALETTE_KEYS } from '@openuidev/react-ui'
import { defineArtifactRenderer } from '@openuidev/react-headless'
import '@openuidev/react-ui/index.css'
import { DraftAction } from './MessageBlocks'
import { UIHost, UIMessage, Fallback, type Fields, type Surface } from './OpenUISurface'
import AppIcon from './AppIcon'
import { sageCards } from './SageCards'
import { FormButton, FormInput, FormNumberInput, FormTextarea, FormSelect } from './FormField'
import styles from './OpenUISurface.module.css'

const SageDraft = defineComponent({
  name: 'SageDraft',
  props: z.object({ text: z.string().max(500) }),
  description: 'Append a visible suggestion to the Sage composer for review',
  component: ({ props }) => {
    const draft = useContext(DraftAction)
    const streaming = useIsStreaming()
    return <FormButton className={styles.chip} disabled={!draft || streaming} onClick={() => draft?.(props.text)}>{props.text}</FormButton>
  },
})
// Preserve the official schema, reactive fields and validation, with Sage's shared keyboard and focus behavior.
const inputs = ['Input', 'TextArea', 'Select'].map(name => {
  const definition = openuiLibrary.components[name]
  return defineComponent({
    name, props: definition.props, description: definition.description,
    component: ({ props }) => {
      const streaming = useIsStreaming()
      const disabled = !useContext(DraftAction) || streaming
      const field = useStateField<string>(props.name, props.value)
      const validation = useFormValidation()
      const rules = React.useMemo(() => parseStructuredRules(props.rules), [props.rules])
      const id = React.useId()
      useEffect(() => {
        if (!validation || !rules.length || streaming) return
        validation.registerField(field.name, rules, () => field.value)
        return () => validation.unregisterField(field.name)
      }, [validation, field.name, field.value, rules, streaming])
      const update = (next: string) => {
        field.setValue(next)
        validation?.clearFieldError(field.name)
      }
      const value = String(field.value ?? '')
      const placeholder = props.placeholder
      if (name === 'Select') {
        const items: { props?: { value?: string; label?: string } }[] = props.items ?? []
        return <FormSelect id={id} ariaLabel={field.name} disabled={disabled} value={value} onChange={update}
          options={[{ label: placeholder || '请选择', value: '', disabled: !!props.rules?.required },
            ...items.flatMap(item => item?.props?.value ? [{ value: item.props.value, label: item.props.label || item.props.value }] : [])]} />
      }
      const shared = { id, value, disabled, placeholder, 'aria-label': field.name, autoComplete: 'off',
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(e.target.value) }
      if (name === 'TextArea') return <FormTextarea {...shared} rows={Math.min(10, Math.max(2, props.rows || 3))} maxLength={4000} />
      if (props.type === 'number') return <FormNumberInput {...shared} step="any" />
      return <FormInput {...shared} type={['url', 'email'].includes(props.type) ? props.type : 'text'} maxLength={1000} />
    },
  })
})
const library = openuiLibrary.extend({ components: { add: [SageDraft, ...sageCards], override: inputs } })

// OpenUI uses the middle stop for one series and its two neighbors for two.
const palette = (colors: string[]) => Object.fromEntries(CHART_PALETTE_KEYS.map(key => [key, colors]))
const lightTheme = palette(['#769160', '#b25f63', '#617fa3', '#247b70', '#a87842', '#8972a1'])
const darkTheme = palette(['#acce95', '#e58e92', '#91b2da', '#69c5ae', '#e2b47e', '#b5a2d1'])

// Match calls, ignoring words in captions and source excerpts.
function needsWorkspace(code: string) {
  const calls = code.replace(/"(?:\\.|[^"\\])*"/g, '""')
  return /\b(?:\w*Chart|Form|Tabs|EditableTable|SageCompare|CodeBlock|CalendarHeatmap)\s*\(/.test(calls)
    || (calls.match(/\bCol\s*\(/g)?.length ?? 0) >= 4
    || (calls.match(/\bTable\s*\(/g)?.length ?? 0) > 1
}

const theme = (): 'light' | 'dark' => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

function draftText(event: ActionEvent) {
  const rows = [event.humanFriendlyMessage]
  for (const [name, group] of Object.entries(event.formState ?? {})) {
    if (name !== event.formName || !group || typeof group !== 'object') continue
    for (const [field, entry] of Object.entries(group)) {
      const value = entry && typeof entry === 'object' && 'value' in entry ? entry.value : entry
      if (value != null && value !== '') rows.push(field + '：' + (typeof value === 'object' ? JSON.stringify(value) : value))
    }
  }
  return rows.join('\n').trim()
}

function Program({ surface, streaming }: { surface: Surface; streaming: boolean }) {
  const host = useContext(UIHost)
  const message = useContext(UIMessage)
  const draft = useContext(DraftAction)
  const [mode, setMode] = useState(theme)
  const [failure, setFailure] = useState<'partial' | 'invalid'>()
  const [notice, setNotice] = useState('')
  useEffect(() => { setNotice('') }, [surface.code])
  const saved = message?.openUIState?.[surface.key]
  const local = useRef(saved)
  const hydration = useRef(saved)
  const revision = useRef(0)
  // Remount only for updates from the other view. Local typing must keep focus and selection.
  if (saved !== local.current) {
    revision.current++
    local.current = saved
    hydration.current = saved
  }
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(theme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  const errors = useCallback((items: OpenUIError[]) => {
    const errors = items.filter(item => item.severity !== 'warning')
    setFailure(errors.some(item => item.code === 'parse-failed') ? 'invalid' : errors.length ? 'partial' : undefined)
  }, [])
  const update = (state: Fields) => {
    if (!host || streaming || !message || !draft) return
    const json = JSON.stringify(state)
    if (json.length > 32000) { setNotice('当前表单内容过长，未保存此次更改。'); return }
    if (json === JSON.stringify(local.current ?? {})) return
    const next = JSON.parse(json)
    local.current = next
    host.save(surface, next)
  }
  const action = (event: ActionEvent) => {
    if (streaming || !draft) return
    if (event.type !== 'continue_conversation') { setNotice('此操作不受支持。'); return }
    const text = draftText(event)
    if (!text) return
    draft(text)
    setNotice('已填入输入框，确认后发送。')
  }
  if (failure === 'invalid' && !streaming) return <Fallback code={surface.code} />
  return <ThemeProvider lightTheme={lightTheme} darkTheme={darkTheme} mode={mode} cssSelector=".sage-openui">
    <div className={'sage-openui ' + styles.content} onClickCapture={e => {
      if ((e.target as Element).closest('a')) { e.preventDefault(); e.stopPropagation(); setNotice('请通过对话正文中的链接访问网页。') }
    }}>
      <Renderer key={revision.current} library={library} response={surface.code} isStreaming={streaming}
        initialState={hydration.current} onStateUpdate={update} onAction={action} onError={errors} toolProvider={null} publishObservability={false} />
    </div>
    {!streaming && failure === 'partial' && <small role="status">部分组件未能显示。</small>}
    {notice && <small role="status">{notice}</small>}
  </ThemeProvider>
}

// Sage owns thread IDs, persistence and the tab strip. Use the headless artifact contract for both views.
const interactive = defineArtifactRenderer<Surface>({
  type: 'sage.openui', toolName: 'sage_openui',
  parser({ response }, { isStreaming }) {
    const item = response as Surface
    if (!item?.code) return null
    return { props: item, meta: isStreaming ? null : { id: item.messageId + ':' + item.key, version: 1, heading: item.title } }
  },
  preview: (surface, controls) => <>
    <Program surface={surface} streaming={controls.isStreaming} />
    {!controls.isStreaming && needsWorkspace(surface.code) && <button className={styles.open} type="button" onClick={controls.open}>
      <AppIcon name="sidebar" size={15} />在工作区打开
    </button>}
  </>,
  actual: surface => <Program surface={surface} streaming={false} />,
})

export default function OpenUIRuntime({ surface, panel, streaming }: { surface: Surface; panel: boolean; streaming: boolean }) {
  const host = useContext(UIHost)
  const parsed = interactive.parser({ args: undefined, response: surface }, { isStreaming: streaming })
  if (!parsed) return null
  if (!host && !panel) return <Program surface={surface} streaming={streaming} />
  const open = () => host?.open(parsed.props)
  return <>{(panel ? interactive.actual : interactive.preview)(parsed.props, {
    isStreaming: streaming, isActive: panel, open, toggle: open, close: () => {},
  })}</>
}
