import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { RadarChart as RadarSeries, type RadarSeriesOption } from 'echarts/charts'
import { RadarComponent, type RadarComponentOption } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { DIMENSIONS } from '../core/dimensions'
import type { Candidate, DimensionKey } from '../core/types'

echarts.use([RadarSeries, RadarComponent, CanvasRenderer])

type ChartOption = echarts.ComposeOption<RadarSeriesOption | RadarComponentOption>

const NAMES = new Map(DIMENSIONS.map((d) => [d.key, d.name]))
const nameOf = (key: DimensionKey): string => NAMES.get(key) ?? key
/** A radar with fewer axes than this is a line or a point, so a table is shown instead. */
const MIN_AXES = 3

export interface RadarChartProps {
  /** The enabled dimensions, in display order. */
  dims: DimensionKey[]
  scores: Candidate['scores']
  size: 'mini' | 'full'
}

function cellText(score: Candidate['scores'][DimensionKey]): string {
  if (!score) return '待评'
  return score.status === 'not_mentioned' || score.score === null ? '未提及' : `${score.score}/10`
}

function buildOption(dims: DimensionKey[], scores: Candidate['scores'], size: 'mini' | 'full'): ChartOption {
  const mini = size === 'mini'
  return {
    animation: false,
    radar: {
      indicator: dims.map((key) => ({
        name: mini ? '' : nameOf(key) + (scores[key]?.status === 'not_mentioned' ? '（未提及）' : ''),
        max: 10,
      })),
      radius: mini ? '70%' : '54%',
      splitNumber: 5,
      axisName: {
        show: !mini,
        color: '#4b5563',
        fontSize: 12,
        // Break long names in two lines so they are not clipped at the edge of the canvas.
        formatter: (value?: string) => {
          const name = value ?? ''
          if (name.length <= 5) return name
          const cut = Math.ceil(name.length / 2)
          return `${name.slice(0, cut)}\n${name.slice(cut)}`
        },
      },
      splitArea: { show: false },
      axisLine: { lineStyle: { color: '#e3e6ec' } },
      splitLine: { lineStyle: { color: '#e3e6ec' } },
    },
    series: [
      {
        type: 'radar',
        symbolSize: mini ? 0 : 5,
        // A dimension without a score, or "not mentioned", is drawn as 0.
        data: [{ value: dims.map((key) => scores[key]?.score ?? 0) }],
        areaStyle: { opacity: 0.25 },
        lineStyle: { width: mini ? 1.5 : 2 },
        itemStyle: { color: '#2f5bea' },
      },
    ],
  }
}

/**
 * Radar chart of the enabled dimensions. If the canvas cannot be created (jsdom, a locked-down
 * browser) or fewer than 3 dimensions are enabled, the full size shows the same numbers as a table.
 */
export const RadarChart = memo(function RadarChart({ dims, scores, size }: RadarChartProps) {
  const holder = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const [broken, setBroken] = useState(false)
  const drawable = dims.length >= MIN_AXES && !broken
  const option = useMemo(() => buildOption(dims, scores, size), [dims, scores, size])

  useEffect(() => {
    const el = holder.current
    if (!drawable || !el) return
    try {
      chart.current ??= echarts.init(el)
      chart.current.setOption(option, true)
    } catch {
      chart.current?.dispose()
      chart.current = null
      setBroken(true)
    }
  }, [drawable, option])

  useEffect(() => {
    const el = holder.current
    if (!drawable || !el) return
    const resize = () => chart.current?.resize()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    observer?.observe(el)
    window.addEventListener('resize', resize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resize)
      chart.current?.dispose()
      chart.current = null
    }
  }, [drawable])

  if (drawable) {
    const label = `雷达图：${dims.map((key) => `${nameOf(key)} ${cellText(scores[key])}`).join('，')}`
    return <div ref={holder} className={size === 'mini' ? 'chart mini-chart' : 'chart chart-full'} role="img" aria-label={label} />
  }
  if (size === 'mini') return null
  return (
    <table className="radar-table" aria-label="各维度得分">
      <tbody>
        {dims.map((key) => (
          <tr key={key}>
            <th scope="row">{nameOf(key)}</th>
            <td>{cellText(scores[key])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
})
