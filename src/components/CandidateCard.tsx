import type { KeyboardEvent } from 'react'
import { DIMENSIONS } from '../core/dimensions'
import type { RankedCandidate } from '../core/rank'
import type { DimensionKey } from '../core/types'
import { RadarChart } from './RadarChart'

const NAMES = new Map(DIMENSIONS.map((d) => [d.key, d.name]))
const nameOf = (key: DimensionKey): string => NAMES.get(key) ?? key

export interface CandidateCardProps {
  row: RankedCandidate
  /** The enabled dimensions, in display order. */
  dims: DimensionKey[]
  expanded: boolean
  highlighted: boolean
  onToggle(): void
  onRetry(): void
  onRemove(): void
  onOpenResume(): void
}

function StatusTags({ row }: { row: RankedCandidate }) {
  switch (row.status) {
    case 'parsing':
      return <span className="tag info">解析中</span>
    case 'scoring':
      return <span className="tag info">打分中</span>
    case 'failed':
      return <span className="tag bad">失败</span>
    case 'stale':
      return <span className="tag warn">待重评</span>
    case 'done':
      return row.complete ? null : <span className="tag warn">不完整 · {row.missing.map(nameOf).join('、')} 待评</span>
  }
}

/**
 * Five columns of dots, one per dimension, filled in proportion to the score. The row's shape at
 * a glance without a second chart: where someone is strong and where they are thin.
 */
function DimDots({ row, dims }: { row: RankedCandidate; dims: DimensionKey[] }) {
  return (
    <span className="dimdots" aria-hidden="true">
      {dims.map((key) => {
        const score = row.candidate.scores[key]?.score ?? 0
        return <i key={key} className={score > 0 ? 'on' : undefined} style={{ opacity: score > 0 ? 0.28 + score * 0.072 : 0.16 }} />
      })}
    </span>
  )
}

export function CandidateCard({ row, dims, expanded, highlighted, onToggle, onRetry, onRemove, onOpenResume }: CandidateCardProps) {
  const { candidate: c } = row
  const hasScores = row.status === 'done' || row.status === 'stale'

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onToggle()
  }

  return (
    <article className={highlighted ? 'cand hl' : 'cand'} data-testid="candidate-card" data-status={row.status}>
      <div className="cand-head" role="button" tabIndex={0} aria-expanded={expanded} onClick={onToggle} onKeyDown={onKey}>
        <span className={row.rank === 1 ? 'rank top' : 'rank'} aria-label="名次">
          {row.rank ?? '—'}
        </span>
        <span className="who">
          <span className="name" title={c.name}>
            {c.name}
          </span>
          <span className="tags">
            <StatusTags row={row} />
            {c.fileName && <span className="tag file">{c.fileName}</span>}
          </span>
        </span>
        <span className="scorebox">
          <span className="total" aria-label="综合分" data-testid="total">
            {hasScores ? row.total.toFixed(1) : '—'}
            <small> 分</small>
          </span>
          <span className="scorebar" aria-hidden="true">
            <i style={{ width: `${hasScores ? Math.max(0, Math.min(100, row.total)) : 0}%` }} />
          </span>
        </span>
        <DimDots row={row} dims={dims} />
      </div>

      {expanded && (
        <div className="detail">
          {row.status === 'failed' && <div className="err">{c.error || '处理失败'}</div>}
          {(row.status === 'parsing' || row.status === 'scoring') && <p className="summary">正在处理，完成后会自动进入排行榜。</p>}
          {hasScores && (
            <>
              {c.summary && <p className="summary">{c.summary}</p>}
              <div>
                <RadarChart dims={dims} scores={c.scores} size="full" />
              </div>
              <div>
                {dims.map((key) => {
                  const s = c.scores[key]
                  if (!s) {
                    return (
                      <div key={key} className="dim-item">
                        <div className="dim-top">
                          <span className="dim-name">{nameOf(key)}</span>
                          <span className="score nm">待评</span>
                        </div>
                      </div>
                    )
                  }
                  const notMentioned = s.status === 'not_mentioned' || s.score === null
                  return (
                    <div key={key} className="dim-item">
                      <div className="dim-top">
                        <span className="dim-name">{nameOf(key)}</span>
                        <span className="bar">
                          <i style={{ width: `${notMentioned ? 0 : (s.score ?? 0) * 10}%` }} />
                        </span>
                        <span className={notMentioned ? 'score nm' : 'score'}>{notMentioned ? '未提及' : `${s.score}/10`}</span>
                      </div>
                      {s.reason && <div className="reason">{s.reason}</div>}
                      {s.evidence.map((e, i) => (
                        <div key={i} className={e.verified ? 'quote ok' : 'quote bad'}>
                          “{e.quote}” <b>{e.verified ? '✓ 已核实' : '⚠ 未能在原文中核实'}</b>
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            </>
          )}
          <div className="foot">
            {row.status === 'failed' && (
              <button type="button" className="btn sm primary" onClick={onRetry}>
                重试
              </button>
            )}
            <button type="button" className="btn sm" onClick={onOpenResume}>
              查看原文
            </button>
            <button type="button" className="btn sm danger" onClick={onRemove}>
              删除
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
