import { useCallback, useEffect, useRef, useState } from 'react'
import type { WechatBotStatus } from '../../../preload'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'
import CustomSelect, { type CustomSelectOption } from './CustomSelect'
import { FormButton } from './FormField'
import styles from './WechatBotSettings.module.css'

type Props = {
  model: string
  options: CustomSelectOption[]
  disabled: boolean
  onModelChange: (value: string) => void
  onStatus: (status: WechatBotStatus) => void
}

const labels = { idle: '未绑定', waiting_scan: '等待扫码', bound: '已绑定', error: '绑定异常', unbound: '已解绑' }

export default function WechatBotSettings({ model, options, disabled, onModelChange, onStatus }: Props) {
  const { confirm } = useAppDialog()
  const [state, setState] = useState<WechatBotStatus>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const version = useRef(0)
  const bound = state?.status === 'bound'

  const request = useCallback(async (action: 'initial' | 'poll' | 'refresh' | 'unbind') => {
    const id = ++version.current
    const api = window.electronAPI
    if (action !== 'poll') {
      setBusy(action === 'unbind' ? '正在解绑' : action === 'refresh' ? '正在刷新' : '正在读取')
      setError('')
    }
    try {
      let result = action === 'unbind' ? await api.unbindWechatBot()
        : action === 'refresh' ? await api.refreshWechatBotQr() : await api.getWechatBotStatus()
      if (id !== version.current) return
      if (action === 'initial' && result.status !== 'bound' && !result.qrDataUrl) {
        setBusy('正在获取二维码')
        result = await api.refreshWechatBotQr()
      }
      if (id !== version.current) return
      setState(result)
      onStatus(result)
      setError('')
    } catch (err) {
      if (id === version.current) setError(err instanceof Error ? err.message : '操作失败，请重试')
    } finally {
      if (id === version.current) setBusy('')
    }
  }, [onStatus])

  useEffect(() => {
    void request('initial')
    return () => { version.current++ }
  }, [request])

  useEffect(() => {
    if (busy || error || !state) return
    const timer = window.setTimeout(() => void request('poll'), 3000)
    return () => window.clearTimeout(timer)
  }, [busy, error, state, request])

  async function unbind() {
    if (await confirm({
      title: '解除微信 ClawBot 绑定？',
      message: '解除绑定会停止微信服务，并清空本机的微信 Bot 消息记录。',
      confirmText: '解除绑定', tone: 'danger',
    })) await request('unbind')
  }

  const waiting = state?.status === 'waiting_scan'
  const message = state?.message
  const notice = error || (state?.status === 'error' || (waiting && message !== '请使用微信中的 ClawBot 扫描二维码完成绑定') ? message : '')
  const scanned = waiting && message?.startsWith('已扫码')
  const status = busy || (error ? '操作失败' : scanned ? '已扫码' : state ? labels[state.status] : '正在读取')
  const modelOptions = [{ value: '', label: '跟随全局聊天模型' }, ...options]
  if (model && !options.some(option => option.value === model)) {
    modelOptions.push({ value: model, label: '已选模型不可用', disabled: true })
  }

  return (
    <section className={styles.page} aria-labelledby="wechat-heading">
      <header className={styles.title}>
        <span className={styles.logo} aria-hidden="true">
          <svg viewBox="0 0 32 32" fill="white">
            <path d="M12 4C6 4 1 8 1 13c0 3 1.7 5.5 4.3 7.1L4 24l4.7-2.1 2.4.4C9 15.2 15.5 10 22.5 10.7 21.3 6.8 17 4 12 4Z"/>
            <path d="M22 12c5 0 9 3.4 9 7.6 0 2.5-1.4 4.6-3.6 6l1 3.2-3.9-1.9C19 28.4 13 25 13 19.6 13 15.4 17 12 22 12Z"/>
            <g fill="#08bc61"><circle cx="8.5" cy="10.7" r="1.4"/><circle cx="15.5" cy="10.7" r="1.4"/><circle cx="19" cy="18" r="1.2"/><circle cx="25" cy="18" r="1.2"/></g>
          </svg>
        </span>
        <div><h2 id="wechat-heading">微信 ClawBot</h2><p>绑定后，可在微信中与 Sage 对话。</p></div>
      </header>
      <section className={styles.card} aria-labelledby="wechat-binding">
        <header className={styles.bar}>
          <h3 id="wechat-binding"><AppIcon name="scan" size={21} />{bound ? '绑定信息' : '扫码绑定'}</h3>
          <span role="status" className={styles.status} data-state={error ? 'error' : state?.status}>{status}</span>
        </header>
        {bound ? (
          <div className={styles.bound}>
            <AppIcon name="check" size={32} />
            <strong>{state.nickname || '微信 ClawBot 已绑定'}</strong>
            <p>打开微信中的 ClawBot，即可与 Sage 对话。</p>
            {error && <FormButton onClick={() => void request('initial')}>重试连接</FormButton>}
          </div>
        ) : (
          <div className={styles.binding}>
            <div className={styles.scanner}>
              <div className={styles.frame}>
                {state?.qrDataUrl && waiting && !busy
                  ? <img src={state.qrDataUrl} alt="微信 ClawBot 绑定二维码" />
                  : <span>{busy || (error || state?.status === 'error' ? '二维码暂不可用' : '请刷新二维码')}</span>}
              </div>
              <button type="button" className={styles.refresh} disabled={!!busy} onClick={() => void request(state ? 'refresh' : 'initial')}>
                <AppIcon name="refresh" size={18} />{busy || '刷新二维码'}
              </button>
            </div>
            <div className={styles.guide}>
              <ol>
                <li>打开手机微信</li>
                <li>进入「我 → 设置 → 插件 → ClawBot」</li>
                <li>扫描二维码并确认绑定</li>
              </ol>
              <p><AppIcon name="info" size={17} />仅用于绑定 ClawBot，不会登录个人微信。</p>
            </div>
          </div>
        )}
        {notice && <p className={styles.notice} role={error || state?.status === 'error' ? 'alert' : 'status'}>{notice}</p>}
        <footer className={styles.footer}>
          <span><AppIcon name="clock" size={17} />{state?.updatedAt ? '更新于 ' + new Date(state.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '暂无更新时间'}</span>
          <FormButton variant="danger" disabled={!bound || !!busy} onClick={unbind}>解除绑定</FormButton>
        </footer>
      </section>
      <div className={styles.model}>
        <AppIcon name="chip" size={25} />
        <div><label htmlFor="wechat-reply-model">回复模型</label><p>为微信 ClawBot 单独指定回复模型。</p></div>
        <CustomSelect id="wechat-reply-model" ariaLabel="回复模型" rootClassName={styles.select}
          disabled={disabled} value={model} onChange={onModelChange}
          options={modelOptions} />
      </div>
    </section>
  )
}
