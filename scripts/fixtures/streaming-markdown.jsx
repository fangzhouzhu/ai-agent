import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import ChatArea from '../../src/renderer/src/components/ChatArea'
import styles from '../../src/renderer/src/components/ChatArea.module.css'
import '../../src/renderer/src/styles/global.css'

const host = document.getElementById('root')
const root = createRoot(host)
const query = selector => host.querySelector(selector)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const check = (ok, label) => { if (!ok) throw new Error(label) }
async function until(test, label) {
  for (let i = 0; i < 100; i++) {
    if (test()) return
    await wait(20)
  }
  throw new Error(label)
}

window.runTests = async show => {
  const pause = () => wait(show ? 1200 : 0)
  let copied
  let code
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { code = value } } })
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme
    host.style.width = theme === 'dark' ? '420px' : '100%'
    let content = ''
    const render = (chunk, status = 'stream') => {
      content += chunk
      const message = {
        id: theme, role: 'assistant', content,
        isStreaming: status === 'stream', isStopped: status === 'stop',
      }
      flushSync(() => root.render(<ChatArea key={theme} messages={[message]} isLoading={message.isStreaming}
        onCopyMessage={m => { copied = m.content }} />))
    }
    render('<think>private</think>#')
    render('# Heading\r')
    render('\n\n- one\n- tw')
    await until(() => query('h2')?.textContent === 'Heading' && query('li:nth-child(2)')?.textContent === 'tw', 'heading and list')
    check(!host.textContent.includes('private'), 'hidden reasoning')
    await pause()
    render('o\n\n| A | B |\n| --')
    await until(() => query('.markdown-body').textContent.includes('| A'), 'incomplete table stays visible')
    render('- | --- |\n| x | y |\n\n``')
    await until(() => query('td:nth-child(2)')?.textContent === 'y', 'GFM table')
    await pause()
    render('`js\n# literal\n\n- item\n| a | b |\n``')
    await until(() => query('pre code')?.textContent.includes('- item'), 'open fence')
    check(!query('h1') && !query('[aria-label="复制代码"]'), 'literal code without Prism toolbar')
    await pause()
    render('`\n\n**bold')
    await until(() => query('.markdown-body p')?.textContent === '**bold', 'unclosed emphasis')
    render('**')
    await until(() => query('strong')?.textContent === 'bold', 'emphasis completed')
    await pause()
    render('', 'done')
    check(query('table') && query('h2') && query('strong'), 'final markdown')
    query('[aria-label="复制代码"]').click()
    check(code === '# literal\n\n- item\n| a | b |', 'copy code')
    query('[aria-label="复制消息"]').click()
    check(copied === content.replace('<think>private</think>', ''), 'copy visible source')
    await pause()

    content = ''
    render('## Long\n\n' + 'paragraph text '.repeat(180) + '\n\n~~~md\n\n# inside\n\n~~~\n\n- start')
    const scroll = query('.' + styles.scroll)
    render('\n- next\n\n' + 'line\n\n'.repeat(50) + 'end')
    await until(() => query('.markdown-body').textContent.endsWith('end') &&
      scroll.scrollHeight > scroll.clientHeight && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2, 'follow delayed layout')
    check(query('pre code').textContent.includes('# inside') && !query('h1'), 'long prefix fence')
    const prefix = query('h2')
    scroll.scrollTop = 50
    // Hidden Electron windows can defer native scroll events until shown.
    scroll.dispatchEvent(new Event('scroll'))
    await wait(80)
    render('\n\n## More')
    await until(() => query('.markdown-body').textContent.endsWith('More'), 'long update')
    await wait(50)
    check(Math.abs(scroll.scrollTop - 50) < 2, 'preserve scrollback')
    check(query('h2') === prefix, 'reuse stable heading')
    render('\n\n```js\nconst x')
    render(' = 1', 'stop')
    await wait(150)
    check(host.textContent.includes('已停止生成') && query('.markdown-body').textContent.includes('const x = 1'), 'stop flushes last chunk')
    query('[aria-label="复制消息"]').click()
    check(copied === content, 'no synthetic closing fence')
    await pause()

    // A tool-assisted reply may deliver the entire answer after verification.
    const renderActivity = (body, streaming, thread = 'activity') => {
      const message = {
        id: 'activity', role: 'assistant', content: body, isStreaming: streaming,
        toolCalls: [{ toolName: 'run_project_command', input: { note: '我会检查页面。', command: 'verify_html demo.html' } }],
        toolResults: [{ toolName: 'run_project_command', result: JSON.stringify({ status: 'completed', output: '检查通过' }) }],
      }
      flushSync(() => root.render(<ChatArea key={thread + theme} messages={[message]} isLoading={streaming} />))
    }
    renderActivity('', true)
    renderActivity('## 结果\n\n' + '检查记录\n\n'.repeat(80), false)
    const view = query('.' + styles.scroll)
    const heading = query('h2').getBoundingClientRect()
    check(heading.top >= view.getBoundingClientRect().top && heading.bottom <= view.getBoundingClientRect().bottom,
      'one-shot answer starts in view')
    check(query('[aria-label="滚动到最新消息"]'), 'can jump to the end of a long result')
    renderActivity('', true, 'before-done')
    const verified = '## 已验证\n\n' + '检查记录\n\n'.repeat(80)
    renderActivity(verified, true, 'before-done')
    renderActivity(verified, false, 'before-done')
    check(query('h2').getBoundingClientRect().top >= 0, 'keep start when the last token arrives before completion')
    renderActivity('', true, 'focus')
    const focusView = query('.' + styles.scroll)
    query('[aria-label="回答过程"] > summary').click()
    await until(() => query('[aria-label="回答过程"] details'), 'tool output opens from the collapsed reply timeline')
    const details = query('[aria-label="回答过程"] details')
    details.open = true
    details.querySelector('summary').focus()
    const position = focusView.scrollTop
    renderActivity('## 结果\n\n' + '更多内容\n\n'.repeat(90), true, 'focus')
    await wait(100)
    check(details.open && document.activeElement === details.querySelector('summary') && focusView.scrollTop === position,
      'keep focus and position while reading tool output')
  }
}
