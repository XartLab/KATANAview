// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { MarketStatus } from '@katanaview/market/market-status'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { localClock } from '@katanaview/market/rules'
import { axisMinutes, axisOf, positionOf, type Axis } from '../kit/market/intraday-axis'

// 个股预览（#2985，TSP W16）的纯逻辑：分时（昨收基线、均价线、午休压缩）、日 K 取最近几根、停牌怎么认。
// 画法在 src/ui（PreviewIntraday、PreviewCandles），这里只算点。

// ---- 分时 ----

/** 分时上的一分钟：x 是这一分钟在横轴上的起点（0 到 1），宽 step；avg 是到这一分钟为止的均价。 */
export type IntradayMinute = {
  readonly time: number
  readonly x: number
  readonly close: number
  readonly avg: number | null
  readonly volume: number
  /** 量柱着色：这一分钟收盘不低于上一分钟（第一分钟比开盘）。照 TSP 多日分时「量柱按前一分钟着色」的口径（intraday-days.ts）。 */
  readonly up: boolean
}

export type IntradaySeries = {
  /** 交易所当地的日子（YYYY-MM-DD）：最新一根所在的那天（盘前、周末看的是上一个交易日）。 */
  readonly date: string
  readonly axis: Axis
  /** 一分钟在横轴上占多宽（1 / 一天的分钟数）。 */
  readonly step: number
  readonly minutes: readonly IntradayMinute[]
}

/**
 * 最新一根所在那天、落在横轴上的分钟（午休、盘前盘后的柱不画，横轴本来就把午休压掉了，所以上午收盘与下午开盘相邻，不留空段）。
 * 均价线同图表「分时」预设（panels/chart/intraday/intraday-preset.ts）的 VWAP 口径：Σ(典型价 × 量) ÷ Σ量，典型价 =（高 + 低 + 收）÷ 3，
 * 每天从头算；还没有成交量的分钟均价是 null（不拿收盘价顶）。没有 K 线是 null。
 */
export function intradaySeries(bars: readonly Bar[], instrument: Instrument, now: number): IntradaySeries | null {
  const latest = bars.at(-1)
  if (!latest) return null
  const axis = axisOf(instrument, latest.time)
  const date = localClock(latest.time, axis.timeZone).date
  // 盘前、休市日取回来的最后一批是上一交易日的：不当今天的画。
  if (date !== localClock(now, axis.timeZone).date) return null
  const minutes: IntradayMinute[] = []
  let amount = 0
  let volume = 0
  let previous: number | null = null
  for (const bar of bars) {
    if (localClock(bar.time, axis.timeZone).date !== date) continue
    const x = positionOf(axis, bar.time)
    if (x === null || !Number.isFinite(bar.close)) continue
    const size = Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0
    amount += ((bar.high + bar.low + bar.close) / 3) * size
    volume += size
    minutes.push({
      time: bar.time,
      x,
      close: bar.close,
      avg: volume > 0 ? amount / volume : null,
      volume: size,
      up: bar.close >= (previous ?? bar.open),
    })
    previous = bar.close
  }
  return { date, axis, step: 1 / axisMinutes(axis), minutes }
}

/**
 * 分时的纵轴：有昨收就围绕昨收上下对称，偏离最大的一边（价格与均价都算）顶到边上，再留一点；
 * 有涨跌停价时不超过它（顶到涨停就是满格）。数据源没给昨收时 base 是 null：不拿别的价顶替昨收（instruments.ts 的 prevClose），
 * 纵轴只按这一天的价铺开。一点偏离也没有时给 1%，线画在正中。一根分钟线都没有是 null。
 */
export function intradayRange(
  minutes: readonly IntradayMinute[],
  prevClose: number | undefined,
  limit?: { up: number; down: number },
): { base: number | null; low: number; high: number } | null {
  if (minutes.length === 0) return null
  const base = prevClose !== undefined && prevClose > 0 ? prevClose : null
  const values = minutes.flatMap((minute) => (minute.avg === null ? [minute.close] : [minute.close, minute.avg]))
  const center = base ?? (Math.min(...values) + Math.max(...values)) / 2
  const reach = Math.max(...values.map((value) => Math.abs(value - center)))
  // 留白：偏离的 8%，上下线不贴边（我们定的，看着舒服的量，没有参照）。
  let span = reach > 0 ? reach * 1.08 : center * 0.01
  if (limit && base !== null) span = Math.min(span, Math.max(limit.up - base, base - limit.down))
  if (!(span > 0)) span = center * 0.01
  return { base, low: center - span, high: center + span }
}

/** 时间刻度：每一段的起点，再加最后一段的终点；相邻两段首尾相接（A 股 11:30 / 13:00）的写成一个「11:30/13:00」。 */
export function axisTicks(axis: Axis): { at: number; text: string }[] {
  const clock = (minute: number) =>
    `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  const total = axisMinutes(axis)
  const ticks: { at: number; text: string }[] = []
  let before = 0
  for (const [index, [from, to]] of axis.spans.entries()) {
    const previous = axis.spans[index - 1]
    if (previous) ticks[ticks.length - 1] = { at: before / total, text: `${clock(previous[1])}/${clock(from)}` }
    else ticks.push({ at: 0, text: clock(from) })
    before += to - from
    ticks.push({ at: before / total, text: clock(to) })
  }
  return ticks
}

// ---- 日 K ----

/** 日 K 看几根：60 根约一个季度、120 根约半年的交易日；默认 60。两档是 #2985 派活时定的（TSP 预览的日 K 是整张 K 线图，没有固定根数）。 */
export const DAILY_COUNTS = [60, 120] as const
export type DailyCount = (typeof DAILY_COUNTS)[number]

/** 最近 count 根（高低不是数的丢掉，不画坏柱）。 */
export function lastDaily(bars: readonly Bar[], count: number): Bar[] {
  return bars
    .filter(
      (bar) => [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite) && bar.high >= bar.low && bar.high > 0,
    )
    .slice(-count)
}

/** 最后一根日 K 只有是今天的才算「今天」（今开、最高、最低、振幅取它）；盘前、休市日它还是上一交易日的。 */
export function todayBar(last: Bar | null, now: number, timeZone: string): Bar | null {
  return last && localClock(last.time, timeZone).date === localClock(now, timeZone).date ? last : null
}

// ---- 停牌 ----

export type Halt =
  /** 今天没停（或说不准）。 */
  | { state: 'none' }
  /** 停牌。basis 说按什么认的：数据源直接说的，或它没说时按成交与日 K 认。 */
  | { state: 'halted'; basis: 'source' | 'no-trade' | 'flat-bar' }

/**
 * 停牌：数据源说停牌（quote.halted）就认。它没说时按看得到的认（不猜）：A 股股票、今天已经开过市（状态是开盘、午休、盘后），
 * 24 小时成交额是 0（no-trade），或今天的日 K 是零量平价（数据源停牌日给昨收，同数据体检 data-health 的 flat-no-volume）。
 * 盘前、集合竞价、休市日、回放（没有市场状态）不下结论。
 */
export function haltOf(
  stock: boolean,
  status: MarketStatus | null,
  quote: Pick<Quote24h, 'quoteVolume' | 'prevClose' | 'last' | 'halted'> | null,
  today: Bar | null,
  now: number,
  timeZone: string,
): Halt {
  if (!stock) return { state: 'none' }
  if (quote?.halted) return { state: 'halted', basis: 'source' }
  if (status !== 'open' && status !== 'break' && status !== 'post') return { state: 'none' }
  if (quote && quote.quoteVolume === 0) return { state: 'halted', basis: 'no-trade' }
  if (
    today &&
    localClock(today.time, timeZone).date === localClock(now, timeZone).date &&
    today.volume === 0 &&
    today.open === today.high &&
    today.open === today.low &&
    today.open === today.close
  )
    return { state: 'halted', basis: 'flat-bar' }
  return { state: 'none' }
}
