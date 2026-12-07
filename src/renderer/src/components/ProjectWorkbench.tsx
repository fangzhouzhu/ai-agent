import React, { useState } from 'react'
import type { Project } from '../../../preload'
import { useAppDialog } from './AppDialogProvider'
import styles from './ProjectWorkbench.module.css'
import AppIcon from './AppIcon'

type Props = React.PropsWithChildren<{
  project: Project
  agentLabel: string
  onUpdate: (name: string | null) => Promise<void>
}>

const ProjectWorkbench: React.FC<Props> = ({ project, agentLabel, onUpdate, children }) => {
  const { confirm, prompt } = useAppDialog()
  const [error, setError] = useState('')

  const rename = async () => {
    const name = await prompt({ title: '重命名项目', initialValue: project.name })
    if (!name?.trim()) return
    try {
      await onUpdate(name)
      setError('')
    } catch (error) { setError(String(error)) }
  }

  const remove = async () => {
    if (!await confirm({
      title: '移除项目？',
      message: '仅从列表移除，磁盘文件、聊天记录和目录授权仍会保留。',
      confirmText: '移除',
    })) return
    try { await onUpdate(null) }
    catch (error) { setError(String(error)) }
  }

  return (
    <div className={styles.workbench}>
      <header className={`${styles.header} conversation-header`}>
        <span className={styles.projectIcon}><AppIcon name="folder" size={18} /></span>
        <strong className={styles.name}>{project.name}</strong>
        <span className={styles.agentBadge}>{agentLabel}</span>
        <button onClick={() => void rename()}>重命名</button>
        <button onClick={() => void remove()}>移除</button>
      </header>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <section className={styles.chat} aria-label="项目对话">{children}</section>
    </div>
  )
}

export default ProjectWorkbench
