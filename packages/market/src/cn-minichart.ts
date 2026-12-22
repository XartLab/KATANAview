// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'

// 自选「图」一组的小图（#2978，TSP W06）的纯计算：分钟柱 → 当天一段分时（午休拼接的横轴）、分时均价、增量合并、
// 纵轴（自适应 / 涨跌停对称）、按像素宽降采样；日 K 小图的蜡烛方向与涨跌。不带 DOM 与 Node，画法在应用里。
// 口径参照 TSP（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-22 读）：
// - frontend/src/components/stock-table/MiniIntraday.tsx：昨收基线、末点相对昨收着色（过基线涨色、不到跌色、压线平色）、涨跌停模式以昨收为轴心对称、
//   数据超出带时以数据为准不裁线；
// - frontend/src/lib/minuteBatchIncremental.ts：按时间 upsert 合并分钟序列；
// - frontend/src/components/stock-table/MiniCandlestick.tsx：一字板（开 = 收）按前一根收盘定涨跌。
// 跟 TSP 不同的：TSP 的横轴按「现有点数铺满」，午休前后两段之间按点的序号排；这里按交易分钟排（09:30–11:30、13:00–15:00 首尾相接，
// 午休不占宽度），盘中只画到当前分钟、右边留空，跟交易软件的分时一致。均价：分钟柱没有成交额，用 (高 + 低 + 收) / 3 × 量 累计近似，
// TSP 用的是成交额 / 成交量（它的分钟线带成交额）。降采样用 M4（每个像素列留首、最低、最高、末四个点，Jugel 等，VLDB 2014
// 《M4: A Visualization-Oriented Time Series Data Aggregation》）：画出来跟不降采样逐像素一样。
// 金样例 cn-minichart.vectors.json 由 scripts/cn_minichart_reference.py 照同一口径另写一份跑出，单测逐条对上。

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const MORNING_FROM = 9 * 60 + 30
const MORNING_TO = 11 * 60 + 30
const AFTERNOON_FROM = 13 * 60
const AFTERNOON_TO = 15 * 60

/** 一天的交易分钟数：上午 120、下午 120（沪深北都是 09:30–11:30、13:00–15:00，收盘集合竞价的三分钟也出柱）。 */
export const CN_MINUTE_SLOTS = 240

/** 北京时间的日子（'YYYY-MM-DD'）。北京时间没有夏令时，固定 UTC+8。 */
export const cnDay = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 北京时间的「HH:MM」。 */
export const cnClock = (time: number): string => new Date(time + BEIJING).toISOString().slice(11, 16)

/** 北京时间自零点起的分钟数。 */
const cnMinutes = (time: number): number => Math.floor((((time + BEIJING) % 86_400_000) + 86_400_000) / MINUTE) % 1440

/**
 * 一根分钟柱（时间是开盘时间）落在横轴第几格（0 到 239）：09:30 是 0、11:29 是 119、13:00 是 120、14:59 是 239。
 * 11:30–12:59 开盘的（有的上游在 11:30 给一点）贴到上午最后一格，15:00 及以后贴到最后一格；09:30 之前（开盘集合竞价那一分钟）是 null。
 */
export function cnMinuteSlot(time: number): number | null {
  const minutes = cnMinutes(time)
  if (minutes < MORNING_FROM) return null
  if (minutes < MORNING_TO) return minutes - MORNING_FROM
  if (minutes < AFTERNOON_FROM) return MORNING_TO - MORNING_FROM - 1
  if (minutes < AFTERNOON_TO) return MORNING_TO - MORNING_FROM + (minutes - AFTERNOON_FROM)
  return CN_MINUTE_SLOTS - 1
}

/** 按时间 upsert：patch 里同一时刻的柱替换旧的（最后一根是走着的那根），按时间升序；keep 给了只留最近的 keep 根。 */
export function mergeBars(base: readonly Bar[], patch: readonly Bar[], keep?: number): Bar[] {
  const byTime = new Map<number, Bar>()
  for (const bar of base) byTime.set(bar.time, bar)
  for (const bar of patch) byTime.set(bar.time, bar)
  const merged = [...byTime.values()].sort((a, b) => a.time - b.time)
  return keep !== undefined && merged.length > keep ? merged.slice(merged.length - keep) : merged
}

/** 一天的分时：那天的柱（含 09:30 之前开盘集合竞价的点）、前一个交易日最后一根的收盘（取到的柱里有才有）。 */
export type CnSession = { day: string; bars: Bar[]; previousClose: number | null }

/** 取到的分钟柱里最近的一天；没有柱是 null。 */
export function cnLatestSession(bars: readonly Bar[]): CnSession | null {
  if (bars.length === 0) return null
  const day = cnDay(bars[bars.length - 1].time)
  let first = bars.length
  while (first > 0 && cnDay(bars[first - 1].time) === day) first -= 1
  return { day, bars: bars.slice(first), previousClose: first > 0 ? bars[first - 1].close : null }
}

/**
 * 分时均价：从这天第一根起累计 Σ((高 + 低 + 收) / 3 × 量) / Σ量；累计量还是 0 的点是 null（开头没成交不画均价）。
 * 交易软件的均价线是累计成交额 / 累计成交量，分钟柱没有成交额，这是近似（差在一分钟里成交落在哪些价位）。
 */
export function cnAverage(bars: readonly Bar[]): (number | null)[] {
  let amount = 0
  let volume = 0
  return bars.map((bar) => {
    if (bar.volume > 0) {
      amount += ((bar.high + bar.low + bar.close) / 3) * bar.volume
      volume += bar.volume
    }
    return volume > 0 ? amount / volume : null
  })
}

/** 着色：末点在基准之上是涨、之下是跌、压线是平（TSP MiniIntraday 的三态）。 */
export const toneAgainst = (value: number, base: number): 'up' | 'down' | 'flat' =>
  value > base ? 'up' : value < base ? 'down' : 'flat'

export type AxisMode = 'auto' | 'limit'

/**
 * 纵轴的价格区间 [min, max]。base 是昨收；low、high 是要放进图里的最低最高（价、均价）；band 是涨跌停价。
 * auto：数据与昨收一起的最低到最高（昨收线总在图里）。limit：以昨收为轴心对称，半幅取涨停、跌停离昨收较远的那一边，
 * 数据跑出带外（不设涨跌幅的新股、数据异常）时半幅跟着数据放大，不把线裁出图外。limit 但没有涨跌停价（不设涨跌幅）时退回 auto，limited 为 false。
 */
export function cnAxis(
  base: number,
  low: number,
  high: number,
  mode: AxisMode,
  band: { up: number; down: number } | null,
): { min: number; max: number; limited: boolean } {
  const lo = Math.min(low, base)
  const hi = Math.max(high, base)
  if (mode !== 'limit' || band === null) return { min: lo, max: hi, limited: false }
  const half = Math.max(band.up - base, base - band.down, hi - base, base - lo)
  return { min: base - half, max: base + half, limited: true }
}

/**
 * M4 降采样：按横坐标分到 pixels 个像素列，每列留第一个、最低、最高、最后一个点的下标（去重、升序）。点数不到 4 × pixels 时原样返回全部下标。
 * xs 是 0 到 1 的横坐标（升序），values 是对应的值（null 的点不参与）。
 */
export function m4Indices(xs: readonly number[], values: readonly (number | null)[], pixels: number): number[] {
  const all: number[] = []
  for (let i = 0; i < xs.length; i += 1) if (values[i] !== null) all.push(i)
  const columns = Math.max(1, Math.floor(pixels))
  if (all.length <= columns * 4) return all
  const kept: number[] = []
  let column = -1
  let first = -1
  let lowest = -1
  let highest = -1
  let last = -1
  const flush = () => {
    if (first < 0) return
    for (const index of [first, lowest, highest, last].sort((a, b) => a - b))
      if (kept[kept.length - 1] !== index) kept.push(index)
  }
  for (const i of all) {
    const at = Math.min(columns - 1, Math.floor(xs[i] * columns))
    const value = values[i] as number
    if (at !== column) {
      flush()
      column = at
      first = lowest = highest = last = i
      continue
    }
    if (value < (values[lowest] as number)) lowest = i
    if (value > (values[highest] as number)) highest = i
    last = i
  }
  flush()
  return kept
}

/** 横坐标 x（0 到 1）最近的点的下标；xs 升序。没有点是 -1。 */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0) return -1
  let lo = 0
  let hi = xs.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (xs[mid] < x) lo = mid + 1
    else hi = mid
  }
  return lo > 0 && x - xs[lo - 1] <= xs[lo] - x ? lo - 1 : lo
}

/** 日 K 小图的一根：方向（开收相等的一字板按前一根收盘定，TSP MiniCandlestick 的规则）与相对前一根收盘的涨跌幅（%）。 */
export type CnCandle = { bar: Bar; tone: 'up' | 'down' | 'flat'; change: number | null }

/** 最近 count 根日 K；bars 多给一根（count + 1）时第一根也有前收。 */
export function cnCandles(bars: readonly Bar[], count: number): CnCandle[] {
  const start = Math.max(0, bars.length - count)
  const out: CnCandle[] = []
  for (let i = start; i < bars.length; i += 1) {
    const bar = bars[i]
    const prev = i > 0 ? bars[i - 1].close : null
    const tone =
      bar.close > bar.open
        ? 'up'
        : bar.close < bar.open
          ? 'down'
          : prev !== null && prev > 0
            ? toneAgainst(bar.close, prev)
            : 'flat'
    out.push({ bar, tone, change: prev !== null && prev > 0 ? ((bar.close - prev) / prev) * 100 : null })
  }
  return out
}
