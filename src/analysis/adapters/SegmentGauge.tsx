// SPDX-License-Identifier: AGPL-3.0-only
import { GaugeBar, type GaugeTone } from '@katana-ui/react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import type { BadgeTone } from '../table-rows'

/** value 是这一段的家数；null 是取不到（段名后写「—」、不占轨道），跟 Histogram 的档一样不当成 0（决策记录 0005）。 */
export type Segment = { label: string; value: number | null; tone: BadgeTone }

/** 家数：负数、非数不是家数，跟取不到一样写「—」，不在轨道上占地方，占比也不算它。 */
const countOf = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) && value >= 0 ? value : null

/**
 * 目录的颜色名到 GaugeBar 的色调：GaugeBar 只有涨 / 跌 / 弱 / 强调四种（KatanaUI #109 第 5 项），没有琥珀；
 * warn（炸板这类）落到强调（Graphite 里是中性亮），意思靠段名写明。
 */
const GAUGE_TONE: Record<BadgeTone, GaugeTone> = { neutral: 'muted', up: 'up', down: 'down', warn: 'accent' }

/**
 * SegmentBar 件的画法：KatanaUI 的多段 GaugeBar（#2192，原来是应用自己的分段条，#443 照 TradingView「市场广度」）。
 * 轨道按家数比例切开，条下每段写「名字 家数 · 占比」（家数带千分位，同 DistributionBars）；取不到的段写「名字 —」。
 * 一段都没有（总数是 0 或取不到）时只写原因或「—」，不画空条。
 * 类名留着 kc-an-segbar：看板里的紧凑间距（board.css）与浏览器测试认它。
 */
export function SegmentGauge({
  label,
  segments,
  reason,
}: {
  label?: string
  segments: readonly Segment[]
  reason?: string | Problem | null
}) {
  const counts = segments.map((segment) => countOf(segment.value))
  const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
  if (total <= 0)
    return (
      <figure className="kc-an-segbar">
        {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
        <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
      </figure>
    )
  return (
    <GaugeBar
      label={label}
      value={null}
      segments={segments.map((segment, i) => {
        const count = counts[i] ?? null
        return {
          value: count ?? 0,
          tone: GAUGE_TONE[segment.tone],
          label:
            count === null
              ? `${segment.label} —`
              : `${segment.label} ${count.toLocaleString('en-US')} · ${((count / total) * 100).toFixed(1)}%`,
        }
      })}
      classes={{
        root: 'kc-an-segbar',
        label: 'kc-an-chart-label',
        track: 'kc-an-segbar-track',
        legend: 'kc-an-segbar-legend',
      }}
    />
  )
}
