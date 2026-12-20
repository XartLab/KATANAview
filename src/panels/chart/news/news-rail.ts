// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { NewsRow } from '../../kit/news/news-data'

// 图表右侧事件栏要列哪些新闻（#2189 第 5、6 节）：点新闻标记开「某一天（或周线月线那一根包着的几天）」，选中日期范围工具再点「区间事件」开一段区间。
// 按图记（一张图一份），视图状态不存档；换品种就关（栏头写着标的，换了就对不上了）。

export type RailTarget = {
  /** day：点标记开的那一天（或周线月线那一根包着的几天）；range：日期范围工具的「区间事件」，按影响类型分组，栏头写区间涨跌。 */
  kind: 'day' | 'range'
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

/** 同一份条件的 news.days 查询（数出这一段一共多少条，事件栏取不全时写「另有 N 条」）；条数与同参数的 /api/feed 相等（运行器 parseDays 的注释）。 */
export function daysParams(target: RailTarget, filter: Record<string, string>): Record<string, unknown> {
  return { symbol: target.symbol, market: target.market, tradeDateFrom: target.from, tradeDateTo: target.to, ...filter }
}

/** 总数比已取的多多少；不比已取的多（刷新时两次取数之间差了一点）数不出来，是 null。 */
export const remainingCount = (total: number, loaded: number): number | null => (total > loaded ? total - loaded : null)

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
      a.kind === b.kind &&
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

/**
 * 绘图区窄于这个宽度（CSS 像素）时，新闻标记的说明缩成状态牌里的一个图标（悬停、聚焦出全文），不占图例的地方（PR #2433 第 96 轮评审：
 * 360 px 宽的格子里全文的牌子把主图例挤成一列）。720 是实测加出来的：900 px 宽的图上主图例第一行（品种、周期、开高低收、涨跌）
 * 量得 462 px，全文的牌子 183 px，加上牌子离右边的 72 px（价格轴）、图例与牌子之间的 8 px 和图例左右各 8 px，共约 741 px，取整往下到 720
 * （差的那点是涨跌那一段，写不下在行尾截掉）。按绘图区的宽切，不按内容量，宽度不变时不会来回切（不抖）。
 */
export const NEWS_NOTE_FULL_MIN = 720

/** 这么宽的绘图区里新闻说明要不要缩成图标；还没量到宽度（null）照常写全文。 */
export const newsNoteCompact = (plotWidth: number | null): boolean =>
  plotWidth !== null && plotWidth < NEWS_NOTE_FULL_MIN

export type RailGroup = { key: string; impact: string | null; rows: NewsRow[] }

/**
 * 区间栏按影响类型分组：组序照分类表（news.meta 的 order），表里没有的排在后面（按名字），没标过的（tagged 为假或没有影响类型）放最后。
 * 组内保持传进来的顺序（服务的时间序）。每个组都带自己的条数，由调用方写在小标题上。
 */
export function groupByImpact(rows: readonly NewsRow[], order: ReadonlyMap<string, number>): RailGroup[] {
  const groups = new Map<string, RailGroup>()
  for (const row of rows) {
    const impact = row.tagged && row.impact !== null ? row.impact : null
    const key = impact ?? ''
    const group = groups.get(key) ?? { key, impact, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  const rank = (group: RailGroup) => (group.impact === null ? Infinity : (order.get(group.impact) ?? 1e6))
  return [...groups.values()].sort(
    (a, b) => rank(a) - rank(b) || (a.impact === null || b.impact === null ? 0 : a.impact < b.impact ? -1 : 1),
  )
}
