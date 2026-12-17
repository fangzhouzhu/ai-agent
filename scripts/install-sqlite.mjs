import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { dirname } from 'node:path'

// npm installs a Node binary. Replace it with the matching Electron prebuild
// before dev or packaging, without requiring a local C++ toolchain.
const require = createRequire(import.meta.url)
const sqlite = require.resolve('better-sqlite3/package.json')
const installer = createRequire(sqlite).resolve('prebuild-install/bin.js')
const version = require('electron/package.json').version
// Do not replace an already usable binary held open by a running dev instance.
const probe = spawnSync(require('electron'), ['-e', "require('better-sqlite3')(':memory:').close()"], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore', windowsHide: true,
})
if (probe.status === 0) process.exit(0)
const result = spawnSync(process.execPath, [installer, '-r', 'electron', '-t', version], {
  cwd: dirname(sqlite), stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
