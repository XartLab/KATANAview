// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 图表右侧事件栏要列哪些新闻（#2189 第 5、6 节）：点新闻标记开「某一天（或周线月线那一根包着的几天）」，选中日期范围工具再点「区间事件」开一段区间。
// 按图记（一张图一份），视图状态不存档；换品种就关（栏头写着标的，换了就对不上了）。

export type RailTarget = {
  symbol: string
  market: string
  /** 起止交易日（YYYY-MM-DD，含）；from === to 是一天，查询参数写 tradeDate，跟 `GET /api/feed?symbol=&market=&tradeDate=` 完全一致。 */
  from: string
  to: string
  /** 区间事件：带上图上自己的 K 线算出的区间涨跌，栏头顶上写。点标记开的是 null。 */
  range: RangeStats | null
}

/** 区间的价（图上的 K 线算的，不是数据集的）：涨跌 = （末根收盘 − 首根开盘）/ 首根开盘。 */
export type RangeStats = {
  open: number
  close: number
  high: number
  low: number
  /** 区间里的交易日数（K 线按交易所时区数出的不同日期）。 */
  days: number
  change: number
}

/** 事件栏要用的查询参数：一天用 tradeDate，几天（周线、月线、区间）用 tradeDateFrom / tradeDateTo。 */
export function railParams(target: RailTarget, filter: Record<string, string>): Record<string, unknown> {
  const base = { symbol: target.symbol, market: target.market }
  return target.from === target.to
    ? { ...base, tradeDate: target.from, ...filter }
    : { ...base, tradeDateFrom: target.from, tradeDateTo: target.to, ...filter }
}

const targets = new Map<string, RailTarget>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

const same = (a: RailTarget | undefined, b: RailTarget | null) =>
  a === undefined
    ? b === null
    : b !== null &&
      a.symbol === b.symbol &&
      a.market === b.market &&
      a.from === b.from &&
      a.to === b.to &&
      a.range?.change === b.range?.change &&
      a.range?.days === b.range?.days

/** 设定（null 关掉）这张图的事件栏；没变不通知。 */
export function setRailTarget(id: string, next: RailTarget | null) {
  if (same(targets.get(id), next)) return
  if (next === null) targets.delete(id)
  else targets.set(id, next)
  emit()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useRailTarget = (id: string): RailTarget | null =>
  useSyncExternalStore(subscribe, () => targets.get(id) ?? null)

// 新闻标记没画出来的原因（回放中、没有新闻数据源、取数失败、只取了最近 800 天）：写在图右上角的状态牌里，不画空带冒充「没有新闻」。
const notes = new Map<string, string>()

/** 设定（null 清掉）这张图新闻标记的说明；没变不通知。 */
export function setNewsNote(id: string, next: string | null) {
  if (notes.get(id) === (next ?? undefined)) return
  if (next === null) notes.delete(id)
  else notes.set(id, next)
  emit()
}
export const useNewsNote = (id: string): string | null => useSyncExternalStore(subscribe, () => notes.get(id) ?? null)
