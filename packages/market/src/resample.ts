import type { Bar } from '@katanaview/chart'

// 交易所不提供的周期由更小的周期合成（照 TradingView 的自定义周期）：分钟桶按 epoch 对齐，月桶按 UTC 日历。

export type BucketRule = { kind: 'minutes'; size: number } | { kind: 'months'; size: number }

export function bucketStart(time: number, rule: BucketRule): number {
  if (rule.kind === 'minutes') {
    const span = rule.size * 60_000
    return Math.floor(time / span) * span
  }
  const date = new Date(time)
  const month = date.getUTCMonth()
  return Date.UTC(date.getUTCFullYear(), month - (month % rule.size), 1)
}

function combine(time: number, bars: readonly Bar[]): Bar {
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
  return { time, open: bars[0].open, high, low, close: bars[bars.length - 1].close, volume, ...(hasBuy ? { buyVolume: buy } : {}) }
}

/** 升序基础 K 线 → 合成 K 线。第一个桶若缺开头（被分页截断）就丢掉。 */
export function aggregateBars(bars: readonly Bar[], rule: BucketRule): Bar[] {
  const groups: { time: number; bars: Bar[] }[] = []
  for (const item of bars) {
    const start = bucketStart(item.time, rule)
    const last = groups[groups.length - 1]
    if (last && last.time === start) last.bars.push(item)
    else groups.push({ time: start, bars: [item] })
  }
  if (groups.length > 0 && groups[0].bars[0].time !== groups[0].time) groups.shift()
  return groups.map((group) => combine(group.time, group.bars))
}

/** 实时合成：喂进一根基础 K 线（可能是同一根的反复更新），吐出它所在桶的最新合成 K 线。 */
export function createLiveAggregator(rule: BucketRule): (bar: Bar) => Bar {
  let bucket = -Infinity
  const parts = new Map<number, Bar>()
  return (item) => {
    const start = bucketStart(item.time, rule)
    if (start !== bucket) { bucket = start; parts.clear() }
    parts.set(item.time, item)
    return combine(bucket, [...parts.values()].sort((a, b) => a.time - b.time))
  }
}
