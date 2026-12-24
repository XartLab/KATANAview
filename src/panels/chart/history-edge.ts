// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'

// 往回翻到头时说清为什么（#3031，TSP X02）：A 股公开数据的分钟线，腾讯只给最近 320 根，更早的服务向东方财富按段取，东方财富也有回溯的尽头；
// 图表往回翻到它给的最早一根（数据源回了空，图表状态 exhausted）时，状态牌写「分钟线更早的没有：东方财富最早到 <日期>」，
// 并指出可以在「连接 › A 股数据源」把分钟K换成本地通达信的 1、5 分钟文件。不补假柱、不插值。
// 走的是图表状态牌（ChartBadges）这条现有的路，和「正在补更早的 K 线…」「由 1m 合成」同一处，不另开浮层。
// 只对内置的「A 股公开数据」说：分钟K被换到了别的源（服务的能力声明 note 里有「分钟K ← …」，router.ts），那边到头的原因不是东方财富。

/** 本机服务里的 A 股数据源（service-sources.ts 的 service: 前缀 + 服务的 ashare）。 */
export const ASHARE_SOURCE = 'service:ashare'

/** A 股公开数据的分钟周期（服务 routing.ts 的 MINUTE_INTERVALS）。 */
const MINUTE_INTERVALS: readonly string[] = ['M1', 'M5', 'M15', 'M30', 'H1']

/** 服务能力声明 note 里「分钟K ← 某源」那一条的描述符 id（router.ts、routing.ts）。 */
const ROUTE_NOTE = 'service.ashare.note.route'
const MINUTE_CAPABILITY = 'service.ashare.cap.minute'

/** note 里有没有「分钟K ← 别的源」：描述符的 values 里递归找（服务给的 note 是线上的消息描述符，values 里套着别的描述符）。 */
export function minuteRoutedAway(note: unknown): boolean {
  if (typeof note !== 'object' || note === null) return false
  const { id, values } = note as { id?: unknown; values?: Record<string, unknown> }
  const capability = values?.capability as { id?: unknown } | undefined
  if (id === ROUTE_NOTE && capability?.id === MINUTE_CAPABILITY) return true
  return Object.values(values ?? {}).some(minuteRoutedAway)
}

/**
 * 北京时间的日期（YYYY-MM-DD）：A 股按交易所当地日期说。连字符用不断行的（U+2011）：说明挤在最早那根左边的窄条里时，
 * 走查（第三轮，英文界面）看到日期在连字符处折成「2026-」「12-08」两行。
 */
const beijingDate = (time: number) =>
  new Date(time + 8 * 3_600_000).toISOString().slice(0, 10).replaceAll('-', '\u2011')

export type HistoryEdgeInput = {
  /** 图的数据源 id（前端的，service: 前缀）与它的能力声明 note。 */
  source: { id: string; note: Text } | null
  /** 图表的周期 id；非时间柱是 null。 */
  interval: string | null
  /** 数据源说没有更早的了（图表状态 exhausted），图上有柱。 */
  exhausted: boolean
  /** 图上最早一根的开盘时间；没有柱是 null。 */
  first: number | null
}

/** 到头时状态牌上的两句（原因、怎么补）；不是 A 股公开数据的分钟线、还没到头时是 null。 */
export function historyEdgeNotes(input: HistoryEdgeInput): readonly string[] | null {
  const { source, interval, exhausted, first } = input
  if (!exhausted || first === null || !source || source.id !== ASHARE_SOURCE) return null
  if (interval === null || !MINUTE_INTERVALS.includes(interval) || minuteRoutedAway(source.note)) return null
  const date = beijingDate(first)
  return [
    t`分钟线更早的没有：东方财富最早到 ${date}`,
    t`更早的可接本地通达信的 1、5 分钟文件（连接 › A 股数据源 › 分钟K）`,
  ]
}
