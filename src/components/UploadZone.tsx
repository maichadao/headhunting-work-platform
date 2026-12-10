import { useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { errorMessage } from '../hooks/useBackend'

export interface UploadZoneProps {
  /** Add the files. Resolves with the names that were skipped as duplicates. */
  onFiles(files: File[]): Promise<{ skipped: string[] }>
  progress: { done: number; total: number }
  /** When set the zone is switched off and shows this text instead of the prompt. */
  disabledReason?: string
}

export function UploadZone({ onFiles, progress, disabledReason }: UploadZoneProps) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const disabled = disabledReason !== undefined

  async function take(files: File[]) {
    if (files.length === 0 || disabled) return
    setNotice(null)
    try {
      const { skipped } = await onFiles(files)
      if (skipped.length > 0) setNotice({ kind: 'info', text: `已存在：${skipped.join('、')}` })
    } catch (e) {
      setNotice({ kind: 'error', text: `上传失败：${errorMessage(e)}` })
    }
  }

  function picked(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = '' // lets the same file be chosen again later
    void take(files)
  }

  function dropped(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setOver(false)
    void take(Array.from(event.dataTransfer.files))
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    input.current?.click()
  }

  const busy = progress.total > 0
  return (
    <div className="upload">
      <div
        className={over ? 'drop over' : 'drop'}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label="上传简历"
        onClick={() => !disabled && input.current?.click()}
        onKeyDown={key}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={dropped}
      >
        {disabled ? disabledReason : '拖拽 PDF / DOCX 到此处，或点击选择文件（存入人才库）'}
        {busy && (
          <span className="progress" role="status">
            进度 {progress.done}/{progress.total}
          </span>
        )}
      </div>
      <input ref={input} type="file" multiple accept=".pdf,.docx" hidden data-testid="resume-input" onChange={picked} />
      {notice && (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={notice.kind === 'error' ? 'err-text' : 'hint'}>
          {notice.text}
        </p>
      )}
    </div>
  )
}
