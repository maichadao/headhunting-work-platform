import { useEffect, useRef, useState } from 'react'

/** How long the button says 已复制 before going back to 复制. */
const COPIED_MS = 2000

/**
 * A user id in a monospace, click-to-select box with a copy button. The Clipboard API only
 * exists in secure contexts (https or localhost), so on a dev server reached by IP it is
 * missing: the id is then selected instead and the reader is told to copy it by hand.
 */
export function CopyableId({ id, buttonClass = 'btn sm' }: { id: string; buttonClass?: string }) {
  const codeRef = useRef<HTMLElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')

  useEffect(() => () => clearTimeout(timer.current), [])

  function selectId(): void {
    const node = codeRef.current
    const selection = window.getSelection()
    if (!node || !selection) return
    const range = document.createRange()
    range.selectNodeContents(node)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  async function copy(): Promise<void> {
    clearTimeout(timer.current)
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(id)
      setState('copied')
      timer.current = setTimeout(() => setState('idle'), COPIED_MS)
    } catch {
      selectId()
      setState('manual')
    }
  }

  return (
    <span className="copy-id">
      <code ref={codeRef}>{id}</code>
      <button type="button" className={buttonClass} onClick={() => void copy()}>
        {state === 'copied' ? '已复制' : '复制'}
      </button>
      {state === 'manual' && (
        <span role="status" className="copy-id-hint">
          无法自动复制，已选中 ID，请按 Ctrl/⌘ + C 复制
        </span>
      )}
    </span>
  )
}
