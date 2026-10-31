// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import type { StudyInput } from './types'

// 订单流指标共用的取数：主动买卖、笔数、会话。照 ATAS 的柱（Candle.Ask / Bid / Ticks）与指标里的会话清零（CheckStartBar）。

const DAY = 86_400_000
const HOUR = 3_600_000

/** 这根柱的主动买、主动卖量（ATAS 的 Ask、Bid）：有价位明细时按价位加（方向不明的不算），没有时用 buyVolume；都没有是 null。 */
export function sides(bar: Bar): [number, number] | null {
  const levels = bar.priceVolumes
  if (levels) {
    let buy = 0
    let sell = 0
    for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) {
      buy += levels[at + PRICE_VOLUME.buyVolume]
      sell += levels[at + PRICE_VOLUME.sellVolume]
    }
    return [buy, sell]
  }
  return bar.buyVolume === undefined ? null : [bar.buyVolume, bar.volume - bar.buyVolume]
}

/** 这根柱的 Delta（主动买减主动卖）；算不出是 null。 */
export function barDelta(bar: Bar): number | null {
  const split = sides(bar)
  return split ? split[0] - split[1] : null
}

/** 这根柱的笔数（ATAS 的 Ticks）：按价位明细加；没有价位明细是 null。 */
export function tradeCount(bar: Bar): number | null {
  const levels = bar.priceVolumes
  if (!levels) return null
  let count = 0
  for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) count += levels[at + PRICE_VOLUME.trades]
  return count
}

/** 会话的编号，换了就清零：默认按 UTC 日（跟逐笔建柱同一个断点）；custom 按每天 start 点（UTC）开始；none 不清零。 */
export function sessionKey(time: number, mode: unknown, start: number): number {
  if (mode === 'none') return 0
  return Math.floor((time - (mode === 'custom' ? start * HOUR : 0)) / DAY)
}

/** 会话清零的两个参数（照 ATAS 的 Session mode / Custom session start）。 */
export const sessionInputs = (label: string): StudyInput[] => [
  {
    key: 'session',
    label,
    type: 'enum',
    default: 'default',
    options: [
      ['default', 'Each session (UTC day)'],
      ['custom', 'Custom session start'],
      ['none', 'Never reset'],
    ],
    legend: false,
  },
  {
    key: 'sessionStart',
    label: 'Custom session start (UTC hour)',
    type: 'int',
    default: 0,
    min: 0,
    max: 23,
    legend: false,
  },
]

/** 只算最近 days 个会话（照 ATAS 的 Days look back）：返回第一根要算的柱的序号；days 是 0 时从头算。会话按 UTC 日。 */
export function lookBack(bars: readonly Bar[], days: number): number {
  if (days <= 0) return 0
  let seen = 0
  for (let index = bars.length - 1; index >= 0; index--) {
    if (index > 0 && sessionKey(bars[index].time, 'default', 0) === sessionKey(bars[index - 1].time, 'default', 0))
      continue
    seen++
    if (seen === days) return index
  }
  return 0
}

/** 价格第一次碰到 price 的那根（from 之后、高低包住它）；碰不到是 null。 */
export function touchAfter(bars: readonly Bar[], from: number, price: number): number | null {
  for (let index = from + 1; index < bars.length; index++)
    if (bars[index].low <= price && bars[index].high >= price) return index
  return null
}

/** 价位明细一行一行读出来：价格升序，[价, 主动买, 主动卖, 成交量, 笔数]。 */
export function levels(bar: Bar): { price: number; buy: number; sell: number; volume: number; trades: number }[] {
  const rows = bar.priceVolumes
  if (!rows) return []
  const out = []
  for (let at = 0; at < rows.length; at += PRICE_VOLUME.stride) {
    out.push({
      price: rows[at + PRICE_VOLUME.price],
      buy: rows[at + PRICE_VOLUME.buyVolume],
      sell: rows[at + PRICE_VOLUME.sellVolume],
      volume: rows[at + PRICE_VOLUME.volume],
      trades: rows[at + PRICE_VOLUME.trades],
    })
  }
  return out
}

/** 一档价位的步长（ATAS 的 InstrumentInfo.TickSize）：图表给了就用（StudyEnv.tick）；没给时取柱里相邻两档价位的最小差，都只有一档时 0。 */
export function priceTick(bars: readonly Bar[], tick: number): number {
  if (tick > 0) return tick
  let step = Infinity
  for (const bar of bars) {
    const rows = bar.priceVolumes
    if (!rows) continue
    for (let at = PRICE_VOLUME.stride; at < rows.length; at += PRICE_VOLUME.stride) {
      const gap = rows[at + PRICE_VOLUME.price] - rows[at - PRICE_VOLUME.stride + PRICE_VOLUME.price]
      if (gap > 0 && gap < step) step = gap
    }
  }
  return Number.isFinite(step) ? step : 0
}
