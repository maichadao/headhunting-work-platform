import { useMemo, useState } from 'react'
import type { RankedCandidate } from '../core/rank'
import type { Job } from '../core/types'
import { CandidateCard } from './CandidateCard'
import { Empty } from './Empty'

export interface LeaderboardProps {
  ranked: RankedCandidate[]
  job: Job
  highlightIds: ReadonlySet<string>
  onRetry(id: string): void
  onRemove(id: string, name: string): void
  onOpenResume(id: string): void
}

/**
 * The ranked cards. The first place and every failed card start open; a click overrides that
 * for the card, and the choice is kept while the ranking moves around.
 */
export function Leaderboard({ ranked, job, highlightIds, onRetry, onRemove, onOpenResume }: LeaderboardProps) {
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const dims = useMemo(() => job.dimensions.filter((d) => d.enabled).map((d) => d.key), [job.dimensions])

  if (ranked.length === 0) {
    return <Empty title="还没有候选人" note="把 PDF 或 DOCX 拖到左侧「人才库」。简历只上传一次，换岗位重新评分即可。" />
  }

  return (
    <div className="board">
      {ranked.map((row) => {
        const id = row.candidate.id
        const expanded = opened[id] ?? (row.rank === 1 || row.status === 'failed')
        return (
          <CandidateCard
            key={id}
            row={row}
            dims={dims}
            expanded={expanded}
            highlighted={highlightIds.has(id)}
            onToggle={() => setOpened((prev) => ({ ...prev, [id]: !expanded }))}
            onRetry={() => onRetry(id)}
            onRemove={() => onRemove(id, row.candidate.name)}
            onOpenResume={() => onOpenResume(id)}
          />
        )
      })}
    </div>
  )
}
