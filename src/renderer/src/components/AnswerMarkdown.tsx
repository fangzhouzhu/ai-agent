import React, { useContext } from 'react'
import type { Components } from 'react-markdown'
import { UIMessage } from './OpenUISurface'
import { withMessageBlocks, Chart } from './MessageBlocks'
import Weather from './Weather'
import styles from './MessageBubble.module.css'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism'

const codeTheme = { ...oneDark, comment: { color: '#a0acbf', fontStyle: 'italic' } }

export const MarkdownPre = withMessageBlocks(({ node, children }) => {
  const element = node?.children[0]
  if (element?.type !== 'element' || element.tagName !== 'code') return <pre>{children}</pre>
  const text = element.children[0]
  const classes = element.properties.className
  const language = Array.isArray(classes) ? classes.find(name => String(name).startsWith('language-')) : undefined
  if (!language || text?.type !== 'text') return <pre>{children}</pre>
  return <CodeBlockWithCopy language={String(language).slice(9)} code={text.value.replace(/\n$/, '')} />
})

const CodeBlockWithCopy = React.memo(function CodeBlockWithCopy({ language, code }: {
  language: string
  code: string
}) {
  const [copied, setCopied] = React.useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch (error) {
      console.error('复制代码失败', error)
    }
  }

  return (
    <div className={styles.codeBlockWithCopy}>
      <div className={styles.codeBlockToolbar}>
        <span className={styles.codeBlockLang}>{language}</span>
        <button
          type="button"
          className={`${styles.codeCopyBtn} ${copied ? styles.codeCopyBtnSuccess : ''}`}
          onClick={handleCopy}
          title="复制代码"
          aria-label="复制代码"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <CodeBody language={language} code={code} />
    </div>
  )
})

const CodeBody = React.memo(function CodeBody({ language, code }: { language: string; code: string }) {
  // Prism can create thousands of styled DOM nodes even for a 16 KiB snippet.
  // Keep long snippets readable and copyable without tokenizing them on mount.
  if (code.length > 6_000 || code.split('\n', 151).length > 150) {
    return <pre><code>{code}</code></pre>
  }
  return (
    <SyntaxHighlighter
      style={codeTheme}
      language={language}
      customStyle={{ margin: 0, borderRadius: 0, fontSize: 'inherit', fontFamily: 'inherit', lineHeight: 'inherit', textShadow: 'none' }}
      codeTagProps={{ style: { whiteSpace: 'var(--chat-code-white-space)' } }}
    >
      {code}
    </SyntaxHighlighter>
  )
})


// Only promote plain cells. Keep links, citations, formatting, and incomplete
// rows intact in the original Markdown table.
export const AnswerTable: NonNullable<Components['table']> = ({node,children}) => {
  const view = useContext(UIMessage)?.answerView
  const fallback = <div className={styles.tableScroll} role="region" aria-label="表格" tabIndex={0}><table>{children}</table></div>
  if (!node || !view || !['weather','bar','line'].includes(view)) return fallback
  const rows: string[][] = []
  for (const group of node.children) {
    if (group.type !== 'element') continue
    for (const tr of group.children) {
      if (tr.type !== 'element' || tr.tagName !== 'tr') continue
      const row: string[] = []
      for (const cell of tr.children) {
        if (cell.type !== 'element') continue
        const value = cell.children[0]
        if (cell.children.length!==1 || value.type!=='text' || !value.value.trim()) return fallback
        row.push(value.value.trim())
      }
      rows.push(row)
    }
  }
  const [header,...data] = rows
  if (!data.length || data.some(row=>row.length!==header.length)) return fallback
  if (view==='weather' && header.join('|').replace(/[(（]?(?:℃|°C)[)）]?/gi,'')==='日期|天气|最高温|最低温'
    && data.length<=14 && data.every(row=>row.slice(2).every(s=>/^[-+−]?\d{1,2}(\.\d+)?\s*(℃|°C|°)?$/i.test(s)))) {
    return <Weather days={data}/>
  }
  if ((view==='line'||view==='bar') && header.length===2 && data.length<=60 &&
    data.every(([label,s])=>label.length<=80 && /^[+-]?\d+(?:\.\d+)?$/.test(s) && Math.abs(Number(s))<=1e100)) {
    const points: [string,number][] = data.map(([label,s])=>[label,Number(s)])
    return <section aria-label={header[1]} className={styles.nativeChart}>
      <strong>{header[1]}</strong>
      <Chart columns={header} key={JSON.stringify(points)} block={{type:'chart',title:header[1],kind:view,points}}/>
    </section>
  }
  return fallback
}
