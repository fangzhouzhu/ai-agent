export type ChatExportFormat = 'json' | 'md'
export type StorageAction = 'status' | 'choose-data' | 'cancel-move' | 'choose-backup' | 'enable' | 'disable' | 'open-backup' | 'open-data'
export type StorageInfo = {
  root: string
  pending?: string
  backupDir: string
  automatic: boolean
  lastBackup?: string
  error?: string
  sizes: { chats: number; knowledge: number; images: number; other: number }
}
