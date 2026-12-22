// SPDX-License-Identifier: AGPL-3.0-only
import { SparkTile } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'
import { useGroupReasons } from '../views/reason-group'

/**
 * Sparkline 件的组件卡画法（display: tile，#669）：KatanaUI 的 SparkTile（组件卡 SparkTile）。KPI 瓦片：点阵小标签、LCD 数、24px 迷你线、一行变化说明。
 * 卡的规则：迷你线不画轴、不画网格、不标数；越低越好的指标（回撤、延迟）线用中性灰；有阈值才画琥珀虚线。
 * 没有数据：数写「—」，线的位置写「—」（少于两个数画不出线），不补样本。change 是小数（0.012 是 1.2%），SparkTile 收百分数。
 * 停住的值（决策记录 0037）：数还是最后一次的，变化那一行写「停在 14:32 · 原因」（同默认读数卡的 StaleNote），不把旧数当现价。
 * 没写标题时读屏只说走势，不留一个空名字加冒号。
 */
export function KpiTile({
  label,
  shown,
  present,
  series,
  change,
  threshold,
  lowerIsBetter,
}: {
  label: string
  shown: Formatted
  present: boolean
  series: readonly number[]
  change?: number
  threshold?: number
  lowerIsBetter?: boolean
}) {
  const { t } = useLingui()
  // 取不到的原因写在变化那一行；在一排读数里交给这一排写一次（views/reason-group.ts）。
  const grouped = useGroupReasons(shown.unavailable ? [shown.text] : [])
  const points = series.length
  const sparkLabel = label
    ? points < 2
      ? t`${label}：没有走势数据`
      : t`${label} 的走势，${points} 个点`
    : points < 2
      ? t`没有走势数据`
      : t`走势，${points} 个点`
  return (
    <SparkTile
      label={label}
      value={present ? shown.text : null}
      series={series}
      sparkLabel={sparkLabel}
      trendTone={lowerIsBetter ? 'neutral' : 'series'}
      threshold={threshold}
      delta={change === undefined ? undefined : change * 100}
      note={
        shown.unavailable ? (
          grouped ? undefined : (
            shown.text
          )
        ) : shown.stale ? (
          <StaleNote className="is-inline" at={shown.stale.at} reason={shown.stale.reason} />
        ) : undefined
      }
    />
  )
}
