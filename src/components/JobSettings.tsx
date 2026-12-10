import { useState } from 'react'
import { DIMENSIONS } from '../core/dimensions'
import { weightPercents } from '../core/rank'
import type { DimensionSetting, Job } from '../core/types'
import { DimensionPanel } from './DimensionPanel'
import { JobEditor } from './JobEditor'

const NAMES = new Map(DIMENSIONS.map((d) => [d.key, d.name]))

export interface JobSettingsProps {
  job: Job
  onSaveJd(jd: string): Promise<Job>
  onDimensions(next: DimensionSetting[]): void
}

/** `5 个维度 · 核心技能 29%`: the one line that lets the bar stay closed most of the time. */
function summarise(settings: DimensionSetting[]): string {
  const percents = weightPercents(settings)
  const on = settings.filter((s) => s.enabled)
  if (on.length === 0) return '未选择维度'
  const heaviest = on.reduce((a, b) => ((percents[b.key] ?? 0) > (percents[a.key] ?? 0) ? b : a))
  return `${on.length} 个维度 · ${NAMES.get(heaviest.key) ?? heaviest.key} ${percents[heaviest.key] ?? 0}%`
}

/**
 * The JD and the weights, folded into one bar. Starts open on a job with no JD yet — that is
 * the one moment the box is the next thing to do — and stays folded afterwards.
 */
export function JobSettings({ job, onSaveJd, onDimensions }: JobSettingsProps) {
  const [open, setOpen] = useState(() => job.jd.trim() === '')

  return (
    <section className={open ? 'settings on' : 'settings'} aria-label="岗位设置">
      <button
        type="button"
        className="settings-sum"
        aria-expanded={open}
        aria-label="岗位设置"
        onClick={() => setOpen((was) => !was)}
      >
        <span className="set-kicker">岗位设置</span>
        <strong className="set-title">{job.title}</strong>
        <span className="set-meta">{summarise(job.dimensions)}</span>
        <span className="set-arrow" aria-hidden="true" />
      </button>
      {open && (
        <div className="settings-body">
          <JobEditor key={job.id} job={job} onSaveJd={onSaveJd} />
          <DimensionPanel settings={job.dimensions} onChange={onDimensions} />
        </div>
      )}
    </section>
  )
}
