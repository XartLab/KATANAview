// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { pricePrecision } from '@katanaview/market/rules'
import type { IntradayPoint } from '../kit/market/intraday-axis'
import { formatChange, formatPrice } from '../kit/symbol/watchlist-model'
import { watchlistGroups, type Watchlist } from '../kit/symbol/watchlists'

// 多股分时（#2236）的纯逻辑：哪些品种上屏、一屏怎么排格子、每格的分时线怎么画。
// 出处：通达信的「多股同列」（一屏把一组股票的分时并排，每格标名称、现价、涨跌幅，点一格进个股；2026-11-21 凭用户描述与通用做法，
// 没有读到官方帮助页，待核对）、TradingView 的多图布局（同一屏并排几张图，联动组决定谁跟谁）。分时线的画法照面板里已有的「分时」预设（intraday-preset.ts）：
// 以昨收为基准、价格轴围绕它上下对称、一天的横轴固定、午休压缩。

/**
 * 一屏最多放几格：起步值，待定（测量票 #2242：每格各订一条 1 分钟 K 线，真实 A 股源按分钟取，没测过 24 路同时订阅的负载与限频）。
 * 超出的不画，面板上写「只显示前 N 只」，按分组挑着看。
 */
export const MAX_CELLS = 24

/** 一屏的列数：auto 按面板的宽高和品种数挑；也可以固定。 */
export const COLUMN_CHOICES = ['auto', '2', '3', '4', '6'] as const
export type ColumnChoice = (typeof COLUMN_CHOICES)[number]
export const columnChoice = (value: unknown): ColumnChoice =>
  COLUMN_CHOICES.includes(value as ColumnChoice) ? (value as ColumnChoice) : 'auto'

// ---- 品种上屏 ----

/** 某个自选列表（可限定一个分组）里要画的品种；section 空是整个列表，找不到的分组按整个列表。 */
export function cellRefs(list: Watchlist, section: string): { refs: string[]; hidden: number } {
  const groups = watchlistGroups(list)
  const picked = section === '' ? undefined : groups.find((group) => group.section?.id === section)
  const all = picked ? picked.refs : groups.flatMap((group) => group.refs)
  return { refs: all.slice(0, MAX_CELLS), hidden: Math.max(0, all.length - MAX_CELLS) }
}

// ---- 一屏的格子 ----

/** 格子的理想宽高比：分时线横着长，取 1.5（宽比高多一半）：我们定的，没有参照。 */
const TARGET_ASPECT = 1.5

/**
 * 几列几行。固定列数就按列数；auto 在 1 到 count 列里挑，让每格的宽高比最接近 TARGET_ASPECT，
 * 再少空格；还没量出面板尺寸（宽高为 0）时取列数 = 向上取整的平方根。纯函数。
 */
export function gridFor(
  count: number,
  width: number,
  height: number,
  columns: ColumnChoice,
): { columns: number; rows: number } {
  if (count <= 0) return { columns: 1, rows: 0 }
  if (columns !== 'auto') {
    const fixed = Math.min(Number(columns), count)
    return { columns: fixed, rows: Math.ceil(count / fixed) }
  }
  if (!(width > 0) || !(height > 0)) {
    const side = Math.ceil(Math.sqrt(count))
    return { columns: side, rows: Math.ceil(count / side) }
  }
  let best = { columns: 1, rows: count, cost: Infinity }
  for (let candidate = 1; candidate <= count; candidate += 1) {
    const rows = Math.ceil(count / candidate)
    const aspect = width / candidate / (height / rows)
    const empty = candidate * rows - count
    const cost = Math.abs(Math.log(aspect / TARGET_ASPECT)) + empty * 0.01
    if (cost < best.cost) best = { columns: candidate, rows, cost }
  }
  return { columns: best.columns, rows: best.rows }
}

/** 一格的画布：宽 200、高 80（SVG 的 viewBox，按格子拉伸）。 */
export const CELL_VIEW = { width: 200, height: 80 } as const
/** 线离上下边留多少（viewBox 单位）。 */
const PAD = 3

/**
 * 分时线的折线点与昨收基准线的纵坐标。纵轴围绕基准对称（照「分时」预设，价格轴围绕昨收对称）：基准是昨收，没有昨收就取第一个点；
 * 上下各取偏离基准最大的那一边。线是平的（一点偏离也没有）时画在正中。点少于两个，折线是空串（只有一点就画不成线）。
 */
export function cellPath(
  points: readonly IntradayPoint[],
  prevClose: number | null,
): { line: string; baseline: number } {
  const middle = CELL_VIEW.height / 2
  const base = prevClose ?? points[0]?.close
  if (base === undefined) return { line: '', baseline: middle }
  const reach = Math.max(0, ...points.map((point) => Math.abs(point.close - base)))
  const scale = reach > 0 ? (middle - PAD) / reach : 0
  const line = points
    .map((point) => `${(point.x * CELL_VIEW.width).toFixed(2)},${(middle - (point.close - base) * scale).toFixed(2)}`)
    .join(' ')
  return { line: points.length >= 2 ? line : '', baseline: middle }
}

export type Tone = 'up' | 'down' | 'flat'

export type CellView = {
  ref: string
  code: string
  name: string
  price: string
  /** 涨跌额（带符号）；没有昨收算不出时是 undefined。 */
  change: string | undefined
  percent: string
  tone: Tone
  line: string
  baseline: number
  /** 昨收（给读屏与提示）；交易所给的，没有就是 undefined。 */
  prevClose: number | undefined
}

const signed = (value: number, precision: number | null) => `${value > 0 ? '+' : ''}${formatPrice(value, precision)}`

/**
 * 一格要写的字与要画的线。现价取实时报价，没有取最后一根 K 线的收盘；涨跌幅有昨收就按昨收算，没有就用报价自带的。
 * 数都没有时价格、涨跌幅写「—」，线是空的：不画假数据。
 */
export function cellView(
  ref: string,
  instrument: Instrument | undefined,
  quote: Quote24h | null,
  series: { points: readonly IntradayPoint[] } | null,
): CellView {
  const points = series?.points ?? []
  const last = quote?.last ?? points[points.length - 1]?.close
  const prevClose = quote?.prevClose
  const percent =
    last !== undefined && prevClose !== undefined && prevClose > 0 ? (last / prevClose - 1) * 100 : quote?.changePercent
  const tone: Tone = percent === undefined || percent === 0 ? 'flat' : percent > 0 ? 'up' : 'down'
  const precision = instrument ? pricePrecision(instrument) : null
  const path = cellPath(points, prevClose ?? null)
  return {
    ref,
    code: instrument?.code ?? ref,
    name: instrument?.name ?? instrument?.code ?? ref,
    price: formatPrice(last, precision),
    change: last !== undefined && prevClose !== undefined ? signed(last - prevClose, precision) : undefined,
    percent: formatChange(percent),
    tone,
    line: path.line,
    baseline: path.baseline,
    prevClose,
  }
}
