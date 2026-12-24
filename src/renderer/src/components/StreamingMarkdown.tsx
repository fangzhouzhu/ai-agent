import { withMessageBlocks } from './MessageBlocks'
import React, { useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Root } from 'mdast'
import styles from './MessageBubble.module.css'

// Keep links inert and avoid fetching images from a still-changing response.
// Plain pre/code also avoids running Prism on every update of an open fence.
const components: Components = {
  pre: withMessageBlocks(({ children }) => <pre>{children}</pre>, true),
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <>{alt}</>,
}

export const StableMarkdown = React.memo(function StableMarkdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
})

type Snapshot = { text: string; blocks: string[]; offset: number }

function prepareFrame(frame: Snapshot) {
  const tail = frame.text.slice(frame.offset)

  // Use the existing GFM parse to find top-level boundaries. Blank lines alone
  // can be inside lists, quotes or fences. Leave the last two nodes editable
  // while a partial marker can still change the preceding block.
  let boundary = 0
  function collectBoundary() {
    return (tree: Root) => {
      for (let i = tree.children.length - 2; i > 0; i--) {
        const start = tree.children[i].position?.start
        if (start?.column === 1 && start.offset && start.offset >= 2048) {
          boundary = start.offset
          break
        }
      }
    }
  }

  const view = (
    <div className={styles.streaming}>
      {frame.blocks.map((block, index) => <StableMarkdown key={index} text={block} />)}
      <ReactMarkdown
        remarkPlugins={tail.length >= 2048 ? [remarkGfm, collectBoundary] : [remarkGfm]}
        components={components}
      >{tail}</ReactMarkdown>
    </div>
  )

  function advance(next: string): Snapshot {
    // Replacements and document-wide references need the entire source.
    if (!next.startsWith(frame.text) || /^ {0,3}\[.+?\]:/m.test(next)) {
      return { text: next, blocks: [], offset: 0 }
    }
    if (!boundary) return { ...frame, text: next }
    return { text: next, blocks: [...frame.blocks, tail.slice(0, boundary)], offset: frame.offset + boundary }
  }
  return { view, advance, delay: tail.length > 8000 ? 100 : 40 }
}

export default function StreamingMarkdown({ text, onLayout }: { text: string; onLayout?: () => void }) {
  const [frame, setFrame] = useState<Snapshot>(() => ({ text, blocks: [], offset: 0 }))
  const latest = useRef(text)
  const pending = useRef<number>()
  const { view, advance, delay } = React.useMemo(() => prepareFrame(frame), [frame])

  useLayoutEffect(() => { onLayout?.() }, [frame, onLayout])

  useLayoutEffect(() => {
    latest.current = text
    if (text === frame.text || pending.current !== undefined) return
    pending.current = window.setTimeout(() => {
      pending.current = undefined
      const next = latest.current
      setFrame(advance(next))
    }, delay)
  }, [text, frame, advance, delay])

  useLayoutEffect(() => () => window.clearTimeout(pending.current), [])
  return view
}
