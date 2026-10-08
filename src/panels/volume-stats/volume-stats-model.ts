import type { Bar } from '@katanaview/chart'

// 成交量统计（OpenMarket Volume Stats，2026-10-08 读自其用户指南与截图）的模型：最近 24 小时、30 分钟一格的
// 主动买、主动卖成交额。数据就是 30 分钟 K 线的 volume 与 buyVolume（#38），不用另开接口。
// - 不指着图时：24 小时成交额，跟前一个 24 小时比的百分比；BUY / SELL 是这 24 小时的。
// - 指着某一格：那一格的成交额，跟前一格比的百分比；BUY / SELL 是那一格的。
//   （指南说悬停时百分比是「跟前一格比」；不悬停时比什么没写，这里取跟前一个 24 小时比，跟「24 小时」的读数对得上。）
// - K 线的量是币，这里按每一格的典型价（(高 + 低 + 收) / 3）折成美元：K 线里没有逐笔的成交额，典型价是通常的近似。
// 格按 UTC 对齐（跟 K 线一样）；没有成交的格算 0。

export const INTERVAL = 'M30'
export const BUCKET_MS = 30 * 60_000
/** 24 小时几格。 */
export const WINDOW = 48

export type VolumeBucket = { time: number; buy: number; sell: number }

/** 典型价折成美元。 */
const typical = (bar: Bar) => (bar.high + bar.low + bar.close) / 3

/** 把一根实时 K 线并进来：同一根就换掉，新的接在后面；按时间排好，只留最近 keep 根。 */
export function mergeBar(bars: readonly Bar[], bar: Bar, keep = 2 * WINDOW): Bar[] {
  const out = bars.filter((item) => item.time !== bar.time)
  out.push(bar)
  out.sort((a, b) => a.time - b.time)
  return out.slice(-keep)
}

/** K 线有没有主动买量：数据源不给就分不出买卖。 */
export const hasBuyVolume = (bars: readonly Bar[]) => bars.every((bar) => bar.buyVolume !== undefined)

/**
 * now 所在的那一格往前 count 格（最早的在前），每格的主动买、主动卖成交额（美元）。end 往前挪 offset 格，
 * 取前一个 24 小时用。
 */
export function bucketsAt(bars: readonly Bar[], now: number, count = WINDOW, offset = 0): VolumeBucket[] {
  const byTime = new Map(bars.map((bar) => [bar.time, bar]))
  const last = Math.floor(now / BUCKET_MS) * BUCKET_MS - offset * BUCKET_MS
  const out: VolumeBucket[] = []
  for (let i = count - 1; i >= 0; i -= 1) {
    const time = last - i * BUCKET_MS
    const bar = byTime.get(time)
    const buy = bar ? (bar.buyVolume ?? 0) * typical(bar) : 0
    const sell = bar ? Math.max(0, bar.volume - (bar.buyVolume ?? 0)) * typical(bar) : 0
    out.push({ time, buy, sell })
  }
  return out
}

/** 头部的读数。time 是指着的那一格（null：没指着，读数是整 24 小时）；change 是百分比，没得比是 null。 */
export type VolumeReadout = { time: number | null; total: number; change: number | null; buy: number; sell: number }

const sum = (buckets: readonly VolumeBucket[]) => buckets.reduce((total, bucket) => total + bucket.buy + bucket.sell, 0)
const percent = (now: number, before: number) => (before > 0 ? (now / before - 1) * 100 : null)

/** buckets 是最近 24 小时，previous 是再往前 24 小时；hover 是指着第几格。 */
export function volumeReadout(buckets: readonly VolumeBucket[], previous: readonly VolumeBucket[], hover: number | null): VolumeReadout {
  if (hover === null || !buckets[hover]) {
    const total = sum(buckets)
    return {
      time: null, total, change: previous.length ? percent(total, sum(previous)) : null,
      buy: buckets.reduce((value, bucket) => value + bucket.buy, 0), sell: buckets.reduce((value, bucket) => value + bucket.sell, 0),
    }
  }
  const bucket = buckets[hover]
  const before = hover > 0 ? buckets[hover - 1] : previous[previous.length - 1]
  const total = bucket.buy + bucket.sell
  return { time: bucket.time, total, change: before ? percent(total, before.buy + before.sell) : null, buy: bucket.buy, sell: bucket.sell }
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 指着的那一格的时刻（本地）：10月8日 08:00（照 OpenMarket 的 Jan 5, 08:00）。 */
export function bucketTime(time: number): string {
  const date = new Date(time)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
