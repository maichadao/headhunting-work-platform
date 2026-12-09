import { DIMENSIONS, applyPreset, type PresetKey } from '../core/dimensions'
import { weightPercents } from '../core/rank'
import type { DimensionSetting, Level } from '../core/types'

const PRESET_LABEL: Record<PresetKey, string> = { balanced: '均衡', experience: '重经验', potential: '重潜力' }
const PRESET_KEYS = Object.keys(PRESET_LABEL) as PresetKey[]
const LEVELS: Level[] = [1, 2, 3, 4, 5]
const DESCRIPTIONS = new Map(DIMENSIONS.map((d) => [d.key, d.description]))
const NAMES = new Map(DIMENSIONS.map((d) => [d.key, d.name]))

export interface DimensionPanelProps {
  settings: DimensionSetting[]
  onChange(next: DimensionSetting[]): void
}

/** Pick the dimensions and how much each one counts. Percentages are the normalised weights. */
export function DimensionPanel({ settings, onChange }: DimensionPanelProps) {
  const percents = weightPercents(settings)
  const update = (key: DimensionSetting['key'], patch: Partial<DimensionSetting>) =>
    onChange(settings.map((s) => (s.key === key ? { ...s, ...patch } : s)))

  return (
    <section className="panel" aria-label="维度与权重">
      <div className="panel-head">
        <h3>维度与权重</h3>
        <div className="presets">
          <span>模板：</span>
          {PRESET_KEYS.map((key) => (
            <button key={key} type="button" className="btn sm" onClick={() => onChange(applyPreset(key))}>
              {PRESET_LABEL[key]}
            </button>
          ))}
        </div>
      </div>
      <div className="dim-grid">
        {settings.map(({ key, enabled, level }) => {
          const name = NAMES.get(key) ?? key
          return (
            <div key={key} role="group" aria-label={name} className={enabled ? 'dim-row' : 'dim-row off'}>
              <label title={DESCRIPTIONS.get(key)}>
                <input type="checkbox" checked={enabled} onChange={(e) => update(key, { enabled: e.target.checked })} />
                {name}
              </label>
              <div className="dots">
                {LEVELS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={n <= level ? 'dot fill' : 'dot'}
                    aria-label={`重要程度 ${n}`}
                    aria-pressed={n === level}
                    disabled={!enabled}
                    onClick={() => update(key, { level: n })}
                  />
                ))}
              </div>
              <span className="pct">{enabled ? `${percents[key] ?? 0}%` : ''}</span>
            </div>
          )
        })}
      </div>
      {!settings.some((s) => s.enabled) && <p className="hint">请至少勾选一个维度，否则无法计算综合分。</p>}
    </section>
  )
}
