import React, { useState } from 'react'
import type { PreviewTarget } from '../../../shared/preview'
import PresentationCard from './PresentationCard'
import { FileMenu } from './ArtifactCard'
import AppIcon from './AppIcon'
import styles from './ResultFile.module.css'

// Use only the paths from successful tool receipts or persisted task outputs.
export default function ResultFile({path,onPreview,taskView}:{path:string;onPreview?:(target:PreviewTarget)=>void;taskView?:boolean}) {
  const [error,setError] = useState('')
  if (/\.pptx$/i.test(path)) return <PresentationCard path={path} taskView={taskView}/>
  const name = path.split(/[\\/]/).at(-1) || path
  const open = async () => {
    setError('')
    try {
      if (onPreview) onPreview({filePath:path})
      else setError(await window.electronAPI.openPath(path) || '')
    } catch (e) { setError(String(e)) }
  }
  return <div className={styles.file}>
    <button className={styles.open} type="button" title={path} onClick={open}>
      <AppIcon name="document" size={19}/><strong>{name}</strong>
      <span>{onPreview?'预览':'打开'}</span>
    </button>
    <FileMenu path={path} onError={setError}/>
    {error && <span role="alert">{error}</span>}
  </div>
}
