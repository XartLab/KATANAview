// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import type { Frame } from './frames'

// 周期的桶（照 TradingView 的周期，2026-10-15 在 tradingview.com 的 BINANCE:BTCUSDT 7 分钟图上核对，见 #225）：
// 秒、分、时的桶从每个 UTC 日 0 点起算，当天最后一根截到日末，次日重新起算；
// 日从 epoch 日起每 N 天一根，周从周一 00:00 UTC 起每 N 周一根，月按 UTC 日历从 1970-01 起每 N 个月一根。
// 日、周、月只从日、周、月合，不从日内合（日历边界以后要交易所日历，#193）。

export type BucketRule =
  /** 秒、分、时：ms 是桶长。 */
  | { kind: 'intraday'; ms: number }
  | { kind: 'days'; size: number }
  | { kind: 'weeks'; size: number }
  | { kind: 'months'; size: number }

const DAY = 86_400_000
const WEEK = 7 * DAY
/** 1970-01-05 是周一，epoch 那天是周四。 */
const MONDAY = 4 * DAY

const UNIT_MS = { S: 1000, M: 60_000, H: 3_600_000 } as const

/** 周期的桶规则。 */
export function bucketRule({ unit, n }: Frame): BucketRule {
  switch (unit) {
    case 'S':
    case 'M':
    case 'H':
      return { kind: 'intraday', ms: n * UNIT_MS[unit] }
    case 'D':
      return { kind: 'days', size: n }
    case 'W':
      return { kind: 'weeks', size: n }
    case 'MN':
      return { kind: 'months', size: n }
  }
}

const dayStart = (time: number) => Math.floor(time / DAY) * DAY
/** 自 1970-01 起的月序号。 */
const monthIndex = (time: number) => {
  const date = new Date(time)
  return (date.getUTCFullYear() - 1970) * 12 + date.getUTCMonth()
}
const monthStart = (index: number) => Date.UTC(1970 + Math.floor(index / 12), ((index % 12) + 12) % 12, 1)

export function bucketStart(time: number, rule: BucketRule): number {
  switch (rule.kind) {
    case 'intraday': {
      const day = dayStart(time)
      return day + Math.floor((time - day) / rule.ms) * rule.ms
    }
    case 'days': {
      const span = rule.size * DAY
      return Math.floor(time / span) * span
    }
    case 'weeks': {
      const span = rule.size * WEEK
      return Math.floor((time - MONDAY) / span) * span + MONDAY
    }
    case 'months':
      return monthStart(Math.floor(monthIndex(time) / rule.size) * rule.size)
  }
}

/** 桶的结束时间（不含）。start 必须是 bucketStart 给的。日内的桶最多到当天结束。 */
export function bucketEnd(start: number, rule: BucketRule): number {
  switch (rule.kind) {
    case 'intraday':
      return Math.min(start + rule.ms, dayStart(start) + DAY)
    case 'days':
      return start + rule.size * DAY
    case 'weeks':
      return start + rule.size * WEEK
    case 'months':
      return monthStart(monthIndex(start) + rule.size)
  }
}

/** 升序的几根 K 线合成一根：开取第一根、收取最后一根、高低取极值、量相加；有一根没有主动买入量，合成的就不带。 */
export function combineBars(time: number, bars: readonly Bar[]): Bar {
  let high = -Infinity
  let low = Infinity
  let volume = 0
  let buy = 0
  let hasBuy = true
  for (const item of bars) {
    high = Math.max(high, item.high)
    low = Math.min(low, item.low)
    volume += item.volume
    if (item.buyVolume === undefined) hasBuy = false
    else buy += item.buyVolume
  }
  return {
    time,
    open: bars[0].open,
    high,
    low,
    close: bars[bars.length - 1].close,
    volume,
    ...(hasBuy ? { buyVolume: buy } : {}),
  }
}
