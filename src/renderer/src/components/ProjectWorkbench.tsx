import React from 'react'
import type { Project } from '../../../preload'
import styles from './ProjectWorkbench.module.css'
import AppIcon from './AppIcon'

type Props = React.PropsWithChildren<{
  action?: React.ReactNode
  project: Project
  /** 当前打开的会话标题；项目刚打开、尚未进入会话时为空 */
  conversationTitle?: string | null
  onEdit: () => void
}>

const ProjectWorkbench: React.FC<Props> = ({ project, conversationTitle, onEdit, children, action }) => {
  return (
    <div className={styles.workbench}>
      <header className={`${styles.header} conversation-header`}>
        <span className={styles.projectIcon}><AppIcon name="folder" size={18} /></span>
        <strong className={styles.name}>
          <span className={styles.projectName} title={project.name}>{project.name}</span>
          {conversationTitle && <span className={styles.convTitle} title={conversationTitle}>{conversationTitle}</span>}
        </strong>
        <button type="button" className={styles.menuTrigger} onClick={onEdit} aria-label="编辑项目" title="编辑项目"><AppIcon name="more" size={17} /></button>
        {action}
      </header>
      <section className={styles.chat} aria-label="项目对话">{children}</section>
    </div>
  )
}

export default ProjectWorkbench
