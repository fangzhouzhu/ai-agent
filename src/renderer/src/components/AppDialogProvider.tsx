import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PrimaryButton, FormButton, FormInput } from './FormField'
import styles from './AppDialogProvider.module.css'

type ConfirmOptions = {
  title?: string
  message: string
  description?: string
  details?: React.ReactNode
  confirmText?: string
  cancelText?: string
  tone?: 'default' | 'danger'
  signal?: AbortSignal
}

export function projectWriteConfirmation(preview: string): ConfirmOptions {
  return {
    title: '确认文件变更',
    message: '请核对文件路径和写入内容。',
    details: <pre className={styles.writePreview}>{preview}</pre>,
    confirmText: '应用变更',
    cancelText: '取消',
  }
}

type PromptOptions = {
  title?: string
  message?: string
  initialValue?: string
  placeholder?: string
  confirmText?: string
  cancelText?: string
}

type DialogContextValue = {
  confirm: (options: ConfirmOptions) => Promise<boolean>
  prompt: (options: PromptOptions) => Promise<string | null>
}

type ConfirmState = ConfirmOptions & {
  resolve: (value: boolean) => void
}

type PromptState = PromptOptions & {
  resolve: (value: string | null) => void
}

const DialogContext = createContext<DialogContextValue | null>(null)

export function useAppDialog(): DialogContextValue {
  const context = useContext(DialogContext)
  if (!context) {
    throw new Error('useAppDialog must be used within AppDialogProvider')
  }
  return context
}

export function showModalWithFocusReturn(dialog: HTMLDialogElement) {
  const previous = document.activeElement
  dialog.showModal()
  return () => {
    dialog.close()
    queueMicrotask(() => {
      if (document.activeElement === document.body && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    })
  }
}

const AppDialogProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [confirmQueue, setConfirmQueue] = useState<ConfirmState[]>([])
  const confirmState = confirmQueue[0] ?? null
  const [promptState, setPromptState] = useState<PromptState | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const promptRef = useRef<HTMLDialogElement>(null)
  const confirmRef = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = promptRef.current
    if (!promptState || !dialog) return
    setPromptValue(promptState.initialValue ?? '')
    const close = showModalWithFocusReturn(dialog)
    inputRef.current?.focus()
    return close
  }, [promptState])

  useLayoutEffect(() => {
    const dialog = confirmRef.current
    if (!confirmState || !dialog) return
    const close = showModalWithFocusReturn(dialog)
    dialog.querySelector<HTMLButtonElement>('footer button')?.focus()
    return close
  }, [confirmState])

  const value = useMemo<DialogContextValue>(() => ({
    confirm: (options) =>
      new Promise<boolean>((resolve) => {
        if (options.signal?.aborted) { resolve(false); return }
        const finish = (value: boolean) => {
          options.signal?.removeEventListener('abort', cancel)
          setConfirmQueue(queue => queue.filter(item => item.resolve !== finish))
          resolve(value)
        }
        const cancel = () => finish(false)
        options.signal?.addEventListener('abort', cancel, { once: true })
        setConfirmQueue(queue => [...queue, {
          ...options,
          confirmText: options.confirmText ?? (options.tone === 'danger' ? '删除' : '确定'),
          cancelText: options.cancelText ?? '取消',
          tone: options.tone ?? 'default',
          resolve: finish,
        }])
      }),
    prompt: (options) =>
      new Promise<string | null>((resolve) => {
        setPromptState({
          title: options.title ?? '请输入内容',
          message: options.message,
          initialValue: options.initialValue ?? '',
          placeholder: options.placeholder ?? '',
          confirmText: options.confirmText ?? '确定',
          cancelText: options.cancelText ?? '取消',
          resolve,
        })
      }),
  }), [])

  return (
    <DialogContext.Provider value={value}>
      {children}
      {confirmState && (
        <dialog role="dialog" aria-modal="true" ref={confirmRef} className={styles.dialog} aria-labelledby="confirm-title" aria-describedby="confirm-description"
          onCancel={() => confirmState.resolve(false)}>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={() => confirmState.resolve(false)}
            aria-label="关闭"
          >
            ×
          </button>
          <div className={styles.body}>
            <div className={styles.titleRow}>
              {confirmState.tone === 'danger' && <div aria-hidden="true" className={styles.warnIcon}>!</div>}
              <div id="confirm-title" className={styles.dialogTitle}>
                {confirmState.title ?? confirmState.message}
              </div>
            </div>
            <div id="confirm-description" className={styles.dialogDescription} tabIndex={confirmState.details ? 0 : undefined}>
              {!confirmState.details
                ? [confirmState.title && confirmState.message, confirmState.description].filter(Boolean).join('\n')
                : <>
                  {confirmState.title && <div>{confirmState.message}</div>}
                  {confirmState.details}
                  {confirmState.description && <div>{confirmState.description}</div>}
                </>}
            </div>
          </div>
          <footer className={styles.footer}>
            <FormButton
              variant="cancel"
              onClick={() => confirmState.resolve(false)}
            >
              {confirmState.cancelText ?? '取消'}
            </FormButton>
            {confirmState.tone === 'danger' ? (
              <button type="button" className={[styles.btn, styles.btnDanger].join(' ')} onClick={() => confirmState.resolve(true)}>
                {confirmState.confirmText ?? '确定'}
              </button>
            ) : (
              <PrimaryButton icon="check" onClick={() => confirmState.resolve(true)}>
                {confirmState.confirmText ?? '确定'}
              </PrimaryButton>
            )}
          </footer>
        </dialog>
      )}
      {promptState && (
        <dialog role="dialog" aria-modal="true" ref={promptRef} className={styles.dialog} aria-labelledby="prompt-title"
          onCancel={() => { promptState.resolve(null); setPromptState(null) }}>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={() => {
              promptState.resolve(null)
              setPromptState(null)
            }}
            aria-label="关闭"
          >
            ×
          </button>
          <div className={styles.body}>
            <div id="prompt-title" className={styles.dialogTitle}>{promptState.title ?? '请输入内容'}</div>
            {promptState.message && (
              <div className={styles.dialogDescription}>{promptState.message}</div>
            )}
            <FormInput
              ref={inputRef}
              aria-label={promptState.title}
              className={styles.input}
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={promptState.placeholder}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  promptState.resolve(promptValue)
                  setPromptState(null)
                }
              }}
            />
          </div>
          <footer className={styles.footer}>
            <FormButton
              variant="cancel"
              onClick={() => {
                promptState.resolve(null)
                setPromptState(null)
              }}
            >
              {promptState.cancelText ?? '取消'}
            </FormButton>
            <PrimaryButton icon="check"
              onClick={() => {
                promptState.resolve(promptValue)
                setPromptState(null)
              }}
            >
              {promptState.confirmText ?? '确定'}
            </PrimaryButton>
          </footer>
        </dialog>
      )}
    </DialogContext.Provider>
  )
}

export default AppDialogProvider
