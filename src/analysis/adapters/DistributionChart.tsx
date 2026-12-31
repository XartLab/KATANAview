// SPDX-License-Identifier: AGPL-3.0-only
import { DistributionBars, type DistributionTone, type DistributionTotals } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import type { BadgeTone } from '../table-rows'
import { binLabel } from './bin-label'
import { useInBoardCell } from './board-cell'
import { countOf } from './SegmentGauge'

export type Bucket = { label: string; count: number | null; tone: BadgeTone }

/** 目录的颜色名到 DistributionBars 的色调（同 GaugeBar 的四种，KatanaUI #109 第 6 项）：没有琥珀，warn 落到强调。 */
const DIST_TONE: Record<BadgeTone, DistributionTone> = { neutral: 'muted', up: 'up', down: 'down', warn: 'accent' }

/**
 * 汇总行只认涨 / 平 / 跌三项（DistributionBars 按色调加家数，次序固定为涨、平、跌）。
 * 写成 warn 的、同一色调写了两项的，定义检查（definition.ts 的 checkHistogram）先拦下来报错，到不了这里。
 */
function totalsOf(summary: readonly { label: string; tone: BadgeTone }[]): DistributionTotals {
  const totals: DistributionTotals = {}
  for (const item of summary) {
    const tone = DIST_TONE[item.tone]
    if (tone === 'up' || tone === 'down' || tone === 'muted') totals[tone] = item.label
  }
  return totals
}

/**
 * Histogram 件分好档那一种（rows + buckets）的画法：KatanaUI 的 DistributionBars（#2192，原来是应用自己的分布柱，#443 照长桥「涨跌分布」）。
 * 柱顶标家数、柱下写档名，下面一行按色调汇总（给空的 summary 就不写这一行）；取不到的档写「—」不画柱。
 * 负数、非数不是家数，跟取不到一样写「—」、不画柱、不进汇总（同 SegmentGauge 的段，#2192 独立审查）。
 * 各档都取不到、或读到的都是 0（盘前、休市）时，照旧画法只写原因或「—」，不画一排 0 柱。
 * 标题与右上角的数据时间是件外面的一行（DistributionBars 只画柱）；类名留着 kc-an-buckets，看板里的紧凑间距认它。
 */
export function DistributionChart({
  label,
  buckets,
  summary,
  asOf,
  reason,
}: {
  label?: string
  buckets: readonly Bucket[]
  summary: readonly { label: string; tone: BadgeTone }[]
  asOf?: string
  reason?: string | Problem | null
}) {
  const { t } = useLingui()
  // 看板的格子里柱子撑满剩下的高（board.css），单开分析面板时照件的默认高。
  const fill = useInBoardCell()
  const counts = buckets.map((bucket) => countOf(bucket.count))
  // 一档有家数才画柱；都是 0 或取不到时给 DistributionBars 空的一列，它写 empty（原因或「—」）。
  const counted = counts.some((count) => count !== null && count > 0)
  return (
    <figure className="kc-an-buckets">
      {(label || asOf) && (
        <figcaption className="kc-an-buckets-head">
          {label && <span className="kc-an-chart-label">{label}</span>}
          {asOf && <span className="kc-an-buckets-time">{asOf}</span>}
        </figcaption>
      )}
      <DistributionBars
        label={label || t`分档分布`}
        bins={(counted ? buckets : []).map((bucket, i) => ({
          key: `${i}`,
          label: binLabel(bucket.label),
          count: counts[i] ?? null,
          tone: DIST_TONE[bucket.tone],
        }))}
        totals={totalsOf(summary)}
        height={fill ? 'fill' : undefined}
        empty={reason ? <ReasonText reason={reason} /> : t`没有数据`}
      />
    </figure>
  )
}
