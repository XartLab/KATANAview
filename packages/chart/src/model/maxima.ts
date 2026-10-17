// SPDX-License-Identifier: AGPL-3.0-only
// 极值标注，照 OpenMarket 图表引擎的 maximaMode（2026-10-06 读自其源码，默认 basic）：
// basic：可见范围里最高的最高价、最低的最低价各标一个（并列取先出现的）。
// advanced：可见范围掐头去尾各 10%，剩下不到 24 根就不标；在其中找波段高低点（前后各 6 根里最高 / 最低，离两头 12 根以内的不算），
// 相邻同向只留更极端的那个，反向要涨跌过自适应幅度、或隔得够远才算新波段；每点带上相对上一点的涨跌幅。

import type { Bar } from './types'

/** change：相对上一点的涨跌幅（小数）；basic 模式为 null，advanced 的第一点为 0。 */
export type Extreme = { index: number; price: number; type: 'high' | 'low'; change: number | null }

const SWING = { trim: 0.1, minBars: 24, edge: 12, side: 6, spacing: 25 } as const

/** 第 from 到 to 根里的最高价与最低价。 */
export function visibleExtremes(bars: readonly Bar[], from: number, to: number): Extreme[] {
  let high = -1
  let low = -1
  for (let index = Math.max(0, from); index <= Math.min(to, bars.length - 1); index++) {
    if (high < 0 || bars[index].high > bars[high].high) high = index
    if (low < 0 || bars[index].low < bars[low].low) low = index
  }
  if (high < 0) return []
  return [
    { index: high, price: bars[high].high, type: 'high', change: null },
    { index: low, price: bars[low].low, type: 'low', change: null },
  ]
}

/** 新波段至少要涨跌多少（百分数）：区间振幅的 15%，限在 0.8%–8%，再按区间长短（根数 / 200，限在 0.3–2）放缩。 */
function swingThreshold(bars: readonly Bar[], first: number, last: number) {
  let high = -Infinity
  let low = Infinity
  for (let index = first; index <= last; index++) {
    high = Math.max(high, bars[index].high)
    low = Math.min(low, bars[index].low)
  }
  const range = ((high - low) / ((high + low) / 2)) * 100
  const scale = Math.max(0.3, Math.min(2, (last - first) / 200))
  return Math.max(0.8, Math.min(8, 0.15 * range)) * scale
}

/** 第 from 到 to 根里的波段高低点，按时间先后。 */
export function swingPoints(bars: readonly Bar[], from: number, to: number): Extreme[] {
  const start = Math.max(0, from)
  const end = Math.min(to, bars.length - 1)
  const trim = Math.floor(SWING.trim * (end - start + 1))
  const first = start + trim
  const last = end - trim
  if (last - first < SWING.minBars) return []
  const threshold = swingThreshold(bars, first, last)
  const apart = Math.max(1, Math.floor((last - first) / SWING.spacing))
  const points: Extreme[] = []
  for (let index = first + SWING.edge; index <= last - SWING.edge; index++) {
    const bar = bars[index]
    let high = true
    let low = true
    for (let k = 1; k <= SWING.side; k++) {
      const before = bars[index - k]
      const after = bars[index + k]
      if (before.high >= bar.high || after.high > bar.high) high = false
      if (before.low <= bar.low || after.low < bar.low) low = false
    }
    if (!high && !low) continue
    const point: Extreme = high
      ? { index, price: bar.high, type: 'high', change: null }
      : { index, price: bar.low, type: 'low', change: null }
    const previous = points[points.length - 1]
    if (!previous) points.push(point)
    else if (point.type === previous.type) {
      if (point.type === 'high' ? point.price > previous.price : point.price < previous.price)
        points[points.length - 1] = point
    } else if (
      Math.abs((point.price - previous.price) / previous.price) * 100 >= threshold ||
      point.index - previous.index >= apart
    )
      points.push(point)
  }
  return points.map((point, index) => ({
    ...point,
    change: index === 0 ? 0 : (point.price - points[index - 1].price) / points[index - 1].price,
  }))
}
