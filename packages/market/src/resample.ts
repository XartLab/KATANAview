import type { Bar } from '@katanaview/chart'

// 周期的桶（照 TradingView 的周期）：分钟桶按 epoch 对齐，周桶从周一 00:00 UTC 开始，月桶按 UTC 日历。

export type BucketRule = { kind: 'minutes'; size: number } | { kind: 'weeks' } | { kind: 'months'; size: number }

const DAY = 86_400_000
const WEEK = 7 * DAY
/** 1970-01-05 是周一，epoch 那天是周四。 */
const MONDAY = 4 * DAY

export function bucketStart(time: number, rule: BucketRule): number {
  if (rule.kind === 'minutes') {
    const span = rule.size * 60_000
    return Math.floor(time / span) * span
  }
  if (rule.kind === 'weeks') return Math.floor((time - MONDAY) / WEEK) * WEEK + MONDAY
  const date = new Date(time)
  const month = date.getUTCMonth()
  return Date.UTC(date.getUTCFullYear(), month - (month % rule.size), 1)
}

/** 桶的结束时间（不含）。start 必须是 bucketStart 给的。 */
export function bucketEnd(start: number, rule: BucketRule): number {
  if (rule.kind === 'minutes') return start + rule.size * 60_000
  if (rule.kind === 'weeks') return start + WEEK
  const date = new Date(start)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + rule.size, 1)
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
