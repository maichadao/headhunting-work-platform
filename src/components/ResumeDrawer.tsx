import { useEffect, useMemo, useRef, useState } from 'react'
import { markQuotes } from '../core/quotes'
import type { Candidate } from '../core/types'
import { errorMessage, useBackend } from '../hooks/useBackend'

export interface ResumeDrawerProps {
  candidate: Candidate
  onClose(): void
}

/** Side panel with the extracted resume text. Quotes the model gave and we verified are marked. */
export function ResumeDrawer({ candidate, onClose }: ResumeDrawerProps) {
  const { storage } = useBackend()
  const closeButton = useRef<HTMLButtonElement>(null)
  const [download, setDownload] = useState<{ url?: string; error?: string }>({})

  const segments = useMemo(() => {
    const quotes = Object.values(candidate.scores).flatMap((s) => (s ? s.evidence.filter((e) => e.verified).map((e) => e.quote) : []))
    return markQuotes(candidate.resumeText, quotes)
  }, [candidate.resumeText, candidate.scores])

  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let alive = true
    let made: string | undefined
    setDownload({})
    if (candidate.resumePath === '') {
      setDownload({ error: '没有保存原件（上传时文件过大或保存失败）' })
      return
    }
    storage.resumeUrl(candidate.resumePath).then(
      (url) => {
        if (!alive) {
          if (url.startsWith('blob:')) URL.revokeObjectURL(url)
          return
        }
        made = url
        setDownload({ url })
      },
      (e: unknown) => {
        if (alive) setDownload({ error: errorMessage(e) })
      },
    )
    return () => {
      alive = false
      if (made?.startsWith('blob:')) URL.revokeObjectURL(made)
    }
  }, [storage, candidate.resumePath])

  return (
    <>
      <div className="drawer-mask on" onClick={onClose} data-testid="drawer-mask" />
      <aside className="drawer on" role="dialog" aria-modal="true" aria-label="简历原文">
        <header>
          <strong>{candidate.name} · 简历原文</strong>
          <button ref={closeButton} type="button" className="btn sm" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="legend">
          绿色高亮 = 评分理由引用且已核实的原文
          {' · '}
          {download.url ? (
            <a href={download.url} download={candidate.fileName}>
              下载原件
            </a>
          ) : download.error ? (
            <span className="err-text">原件不可用：{download.error}</span>
          ) : (
            <span>正在准备下载…</span>
          )}
        </div>
        <div className="body">
          {candidate.resumeText === ''
            ? '（没有提取到文字。可下载原件查看。）'
            : segments.map((s, i) => (s.marked ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
        </div>
      </aside>
    </>
  )
}
