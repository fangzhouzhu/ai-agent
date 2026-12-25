import styles from './FileTypeIcon.module.css'

function fileKind(ext: string) {
  if (ext === 'PDF') return 'pdf'
  if (/^(XLSX?|CSV|TSV|ODS)$/.test(ext)) return 'sheet'
  if (/^(MD|DOCX?|ODT|RTF)$/.test(ext)) return 'document'
  return 'text'
}

export default function FileTypeIcon({ name, className }: { name: string; className?: string }) {
  const ext = /[^/\\.]\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toUpperCase() ?? 'FILE'
  const kind = fileKind(ext)
  return (
    <svg className={`${styles.file} ${className ?? ''}`} data-kind={kind} viewBox="0 0 28 32" aria-hidden="true">
      <path d="M3 1h15l9 9v19q0 2-2 2H3q-2 0-2-2V3q0-2 2-2ZM18 1v7q0 2 2 2h7"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <text x="14" y="22" textAnchor="middle" fill="currentColor" fontSize={ext.length > 3 ? 8 : 9} fontWeight="650">
        {ext.length <= 4 ? ext : 'FILE'}
      </text>
    </svg>
  )
}
