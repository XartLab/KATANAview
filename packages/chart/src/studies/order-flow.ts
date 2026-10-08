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
    for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) { buy += levels[at + PRICE_VOLUME.buyVolume]; sell += levels[at + PRICE_VOLUME.sellVolume] }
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
  { key: 'session', label, type: 'enum', default: 'default', options: [['default', '每个会话（UTC 日）'], ['custom', '自定会话开始'], ['none', '不清零']], legend: false },
  { key: 'sessionStart', label: '自定会话开始（UTC 时）', type: 'int', default: 0, min: 0, max: 23, legend: false },
]
