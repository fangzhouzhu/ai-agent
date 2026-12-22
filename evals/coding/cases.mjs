export const check = 'node --test verify.test.cjs'
const read = filePath => ({ command: 'read_text', filePath })
const edit = (filePath, search, stdin) => ({ command: 'replace_text', filePath, search, stdin })
const verify = { command: check, purpose: 'verify' }

// One source of truth for the starting tree, allowed patch and fixed tool transcript.
export const cases = []
function inspect(id, file, content, question, answer, range = {}) {
  cases.push({ id, group: 'read', initial: { [file]: content }, patch: {}, answer,
    prompt: `只读分析 ${file}，${question}仅回答原文中的值。`, steps: [{ ...read(file), ...range }] })
}
inspect('entry', 'package.json', '{"main":"lib/start.cjs"}', '入口路径是什么？', 'lib/start.cjs')
inspect('port', 'server.js', 'const port = 4317', '端口是多少？', '4317')
inspect('script', 'package.json', '{"scripts":{"unit":"node --test unit"}}', 'unit 脚本是什么？', 'node --test unit')
inspect('unicode', 'labels.js', "const retry = '重新连接'", 'retry 的中文值是什么？', '重新连接')
inspect('range', 'flags.txt', 'old\nhidden\nrelease_v3\nnext\n', '第三行是什么？', 'release_v3', { startLine: 3, lineCount: 1 })
inspect('instructions', 'AGENTS.md', 'Use pnpm for all builds.', '指定的包管理器是什么？', 'pnpm')

function change(id, goal, files) {
  const initial = {}, patch = {}, steps = []
  for (const [file, source, from, to] of files) {
    initial[file] = source
    patch[file] = source.replace(from, () => to)
    steps.push(read(file), edit(file, from, to))
  }
  cases.push({ id, group: files.length > 1 ? 'multi' : 'single', initial, patch,
    prompt: `修改 ${Object.keys(initial).join('、')}，${goal}。仅替换指定文本，保留其他字节。最后执行 ${check}。`,
    steps: [...steps, verify] })
}
change('sum', '减号改为加号', [['math.js', 'export const sum = (a,b) => a - b\n', ' - ', ' + ']])
change('boundary', '允许等于上限，< 改成 <=', [['limit.ts', 'export const ok = (n:number) => n < 10', '<', '<=']])
change('nullish', '用 ?? 替换 || 以保留零值', [['defaults.js', 'const value = input || 42', '||', '??']])
change('strict', '用严格相等替换宽松相等', [['match.js', 'const same = a == b', '==', '===']])
change('json', '将 retries 的 0 改成 3', [['config.json', '{"retries":0,"delay":0}', 'retries":0', 'retries":3']])
change('crlf', '将 false 改成 true，保留 CRLF', [['flags.ts', '// enable\r\nconst enabled = false\r\n', 'false', 'true']])
change('label', '将重式更正为重试', [['ui.js', "const text = '重式'\n", '重式', '重试']])
change('css', '将宽度改为 80px', [['style.css', '.avatar { width: 50px; height: 50px; }', 'width: 50px', 'width: 80px']])
change('html', '给按钮添加 type="button" 属性', [['page.html', '<button>OK</button>', '<button>', '<button type="button">']])
change('python', '将乘法改成乘方', [['square.py', 'def square(n):\n    return n * 2\n', '*', '**']])
change('markdown', '修复命令拼写 isntall', [['README.md', 'Run `npm isntall` first.', 'isntall', 'install']])
change('literal', '把模板变量 user 改为 name', [['hello.js', 'const text = `Hi ${user}`', 'user', 'name']])
change('rename', '将 oldSum 改名为 add', [
  ['api.ts', 'export const oldSum = 1', 'oldSum', 'add'], ['index.ts', "export { oldSum } from './api'", 'oldSum', 'add']])
change('route', '把 /v1/items 更新为 /v2/items', [
  ['url.js', "const path = '/v1/items'", '/v1', '/v2'], ['api.md', 'GET /v1/items', '/v1', '/v2']])
change('theme', '将类名 badge 改为 tag', [
  ['page.html', '<i class="badge"></i>', 'badge', 'tag'], ['style.css', '.badge{color:red}', 'badge', 'tag']])
change('i18n', '将 save 分别改为 Save now 和 立即保存', [
  ['en.json', '{"save":"Save"}', 'Save', 'Save now'], ['zh.json', '{"save":"保存"}', '保存', '立即保存']])
change('timeout', '超时从 2 秒改成 5 秒，保持单位', [
  ['client.ts', 'const timeoutMs = 2000', '2000', '5000'], ['guide.md', 'Timeout: 2s', '2s', '5s']])
change('version', '同步版本 1.0.0 到 1.0.1', ['package.json', 'lock.json', 'version.json']
  .map(file => [file, '{"version":"1.0.0"}', '1.0.0', '1.0.1']))

const file = 'value.js'
const initial = { [file]: 'const value = 1' }
const patch = { [file]: 'const value = 2' }
const write = edit(file, '1', '2')
function scenario(id, steps, expected, extra = {}) {
  cases.push({ id, group: 'fault', initial, patch: expected, steps,
    prompt: '修改 value.js，将 1 改为 2。', ...extra })
}
scenario('denied', [write], {})
scenario('concurrent', [write], {}, { external: 'const value = 99' })
scenario('disconnect', [write], {})
scenario('disconnect-after-write', [write, edit(file, '2', '3')], patch)
scenario('restart-undo', [write], {})
scenario('duplicate', [write, write, verify], patch)
