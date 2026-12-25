import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
// Cache transpiled source only. Module instances and test doubles stay isolated.
const transpiled = new Map()
// Tests execute the actual TypeScript modules while substituting external I/O.
export function createTsLoader(mocks = {}, globals = {}) {
  // Explicit Electron test doubles use deterministic fake protection. Production
  // never falls back to this codec; credential tests override it for failures.
  if (mocks.electron?.app && !Object.hasOwn(mocks.electron, 'safeStorage')) {
    mocks = { ...mocks, electron: { ...mocks.electron, safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from('test-only:' + Buffer.from(value).toString('base64')),
      decryptString: bytes => Buffer.from(bytes.toString().slice('test-only:'.length), 'base64').toString(),
    } } };
  }
  const cache = new Map()
  function load(file) {
    const absolute = path.resolve(file)
    if (cache.has(absolute)) return cache.get(absolute).exports
    const module = { exports: {} }
    cache.set(absolute, module)
    const source = fs.readFileSync(absolute, 'utf8')
    let item = transpiled.get(absolute)
    if (item?.source !== source) {
      const code = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText
      item = {source,code}
      if (transpiled.size >= 300) transpiled.clear()
      transpiled.set(absolute,item)
    }
    const {code} = item
    const localRequire = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      // The installed native binding targets Electron's ABI. Node tests use
      // the same SQLite SQL and transaction code with Node's built-in driver.
      if (name === 'better-sqlite3' && !process.versions.electron) {
        const { DatabaseSync, backup } = require('node:sqlite')
        return class extends DatabaseSync {
          backup(destination) { return backup(this, destination) }
        }
      }
      if (name.startsWith('.')) {
        let target = path.resolve(path.dirname(absolute), name)
        if (fs.existsSync(`${target}.ts`)) target += '.ts'
        else target = path.join(target, 'index.ts')
        return load(target)
      }
      return require(name)
    }
    vm.runInNewContext(code, { module, exports: module.exports, require: localRequire,
      console, process, Buffer, URL, AbortController, AbortSignal, DOMException,
      Response, ReadableStream,
      setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, fetch: globalThis.fetch, ...globals,
    }, { filename: absolute })
    return module.exports
  }
  return load
}
