import { app } from 'electron'
import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { legacyProfile } from '../../shared/legacyProfile'

// Keep existing absolute attachment paths and Electron's encryption keys intact.
export function useExistingProfile() {
  const current = app.getPath('userData')
  const previous = join(app.getPath('appData'), legacyProfile)
  const hasData = (dir: string) => existsSync(join(dir, 'ai-agent')) || existsSync(join(dir, 'sage-storage.json'))
  if (current === join(app.getPath('appData'), app.getName()) && !hasData(current) && hasData(previous)) {
    if (app.getPath('sessionData') === current) app.setPath('sessionData', previous)
    app.setPath('userData', previous)
  }
}

export function renameProfileFiles() {
  const dir = app.getPath('userData')
  for (const suffix of ['mcp.json', 'schedules.json']) {
    const previous = join(dir, legacyProfile + '-' + suffix)
    const current = join(dir, 'sage-' + suffix)
    if (existsSync(previous) && !existsSync(current)) renameSync(previous, current)
  }
}
