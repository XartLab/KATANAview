// SPDX-License-Identifier: AGPL-3.0-only
import { GaugeBar, useEmphasis, type GaugeTone } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../../i18n/problem'
import type { BadgeTone } from '../table-rows'
import { useGroupReasons } from '../views/reason-group'

/** value 是这一段的家数；null 是取不到（段名后写「—」、不占轨道），跟 Histogram 的档一样不当成 0（决策记录 0005）。 */
export type Segment = { label: string; value: number | null; tone: BadgeTone }

/** 家数：负数、非数不是家数，跟取不到一样写「—」，不在轨道上占地方，占比也不算它；分布柱（DistributionChart）的档同一口径。 */
export const countOf = (value: number | null): number | null =>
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
 * 看板边栏（compact）里 GaugeBar 只留一行「名字 数」、不画轨道与图例，各段的数就丢了：这里不走它的 compact，
 * 自己写一行「标题 名字 家数 · 占比 …」，各段照图例的字色（#2192 独立审查）。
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
  const { i18n } = useLingui()
  const compact = useEmphasis() === 'compact'
  const counts = segments.map((segment) => countOf(segment.value))
  const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
  // 取不到的原因：在一排读数里（横排 Row，views/reason-group.ts）交给这一排写一次，条这里只写「—」，
  // 同一张表取不到时不在每根条、每格读数下面各写一遍（#2654：大盘指标没有存档的那天原因写了 12 遍）。
  const reasonText = total > 0 || !reason ? null : typeof reason === 'string' ? reason : renderProblem(reason, i18n)
  const grouped = useGroupReasons(reasonText ? [reasonText] : [])
  // 一段的数都还没到、也没说为什么没有：在等，先占住画好以后的高（analysis.css）。
  const waiting = !reasonText && counts.every((count) => count === null)
  if (total <= 0)
    return (
      <figure className={`kc-an-segbar${waiting ? ' is-waiting' : ''}`}>
        {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
        <p className="kc-an-table-reason">{reasonText && !grouped ? reasonText : '—'}</p>
      </figure>
    )
  const parts = segments.map((segment, i) => {
    const count = counts[i] ?? null
    return {
      value: count ?? 0,
      tone: GAUGE_TONE[segment.tone],
      label:
        count === null
          ? `${segment.label} —`
          : `${segment.label} ${count.toLocaleString('en-US')} · ${((count / total) * 100).toFixed(1)}%`,
    }
  })
  if (compact)
    return (
      <figure className="k-gauge kc-an-segbar" data-emphasis="compact">
        <figcaption className="k-gauge-head">
          {label && <span className="k-gauge-label kc-an-chart-label">{label}</span>}
          <ul className="k-gauge-legend kc-an-segbar-legend">
            {parts.map((part, i) => (
              <li key={i} data-tone={part.tone}>
                {part.label}
              </li>
            ))}
          </ul>
        </figcaption>
      </figure>
    )
  return (
    <GaugeBar
      label={label}
      value={null}
      segments={parts}
      classes={{
        root: 'kc-an-segbar',
        label: 'kc-an-chart-label',
        track: 'kc-an-segbar-track',
        legend: 'kc-an-segbar-legend',
      }}
    />
  )
}
