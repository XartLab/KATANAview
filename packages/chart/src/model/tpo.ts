// SPDX-License-Identifier: AGPL-3.0-only
import { periodKey, periodStart } from '../studies/profile'
import type { Bar, TpoOptions } from './types'

// TPO（Time Price Opportunity）的纯计算：每个时段一个轮廓，一根柱一块、一块一个字母，字母放在那根柱的高低之间的每一行。
// 画法在 render/tpo.ts。
// - 块照 TradingView 的 TPO 图型，块长就是周期：时间柱按时间排，第 0 块是时段开始的那一段（A），A–Z 再 a–z（中间缺了的柱，
//   字母照样往后数）；不是时间柱时按柱的先后。
// - POC 与价值区照 ATAS 开源的 DynamicLevels.cs（UpdateTpoPoc、GetTpoValueArea，2026-10-09 读）：POC 是 TPO 最多的那一行，
//   并列时取离轮廓中间最近的、再一样取高的；价值区从 POC 起每次比上面两行与下面两行的 TPO 数，加多的那边（一样多加上面），
//   加到够 valueArea 为止。行跟足迹的行一样从 0 价位对齐（第 k 行是 [k·group·tick, (k+1)·group·tick)）。

/** 一行：行号（价格是 key·group·tick）与碰到这一行的块（块号升序）。 */
export type TpoRow = { key: number; blocks: number[] }

export type TpoProfile = {
  /** 这个时段的第一根、最后一根柱的序号。 */
  from: number
  to: number
  /** 行，行号升序；没有块碰到的行不给。 */
  rows: TpoRow[]
  /** 每块是哪根柱（拆开画时按它放）。 */
  barOf: Map<number, number>
  /** POC 的行号；价值区、初始平衡的最低最高行号。 */
  poc: number
  valueArea: { low: number; high: number }
  initialBalance: { low: number; high: number } | null
}

/**
 * 全部柱的 TPO 轮廓。tick 是最小价位，group 是几个最小价位一行，intervalMs 是周期（不是时间柱时 null）。
 * start：从第几根起算（必须是某个时段的第一根，给了就只返回那一根起的轮廓）；实时更新只重算最后一个时段时用，见 render/tpo.ts。
 */
export function tpoProfiles(
  bars: readonly Bar[],
  tick: number,
  group: number,
  options: TpoOptions,
  intervalMs: number | null,
  start = 0,
): TpoProfile[] {
  const profiles: TpoProfile[] = []
  const rowOf = (price: number) => Math.floor(Math.round(price / tick) / group)
  const key = (bar: Bar) => periodKey(bar.time, options.period, options.sessionStart)
  let from = start
  for (let index = start + 1; index <= bars.length; index++) {
    if (index < bars.length && key(bars[index]) === key(bars[from])) continue
    const periodBegin = periodStart(bars[from].time, options.period, options.sessionStart)
    const rows = new Map<number, number[]>()
    const barOf = new Map<number, number>()
    let first = Infinity
    let ibLow = Infinity
    let ibHigh = -Infinity
    for (let at = from; at < index; at++) {
      const bar = bars[at]
      const block = intervalMs ? Math.floor((bar.time - periodBegin) / intervalMs) : at - from
      barOf.set(block, at)
      first = Math.min(first, block)
      const low = rowOf(bar.low)
      const high = rowOf(bar.high)
      for (let row = low; row <= high; row++) {
        const list = rows.get(row)
        if (list) list.push(block)
        else rows.set(row, [block])
      }
    }
    for (const [block, at] of barOf) {
      if (block >= first + options.initialBalance) continue
      ibLow = Math.min(ibLow, rowOf(bars[at].low))
      ibHigh = Math.max(ibHigh, rowOf(bars[at].high))
    }
    const sorted = [...rows].sort((a, b) => a[0] - b[0]).map(([row, blocks]) => ({ key: row, blocks }))
    if (sorted.length > 0) {
      const poc = tpoPoc(sorted)
      profiles.push({
        from,
        to: index - 1,
        rows: sorted,
        barOf,
        poc,
        valueArea: tpoValueArea(sorted, poc, options.valueArea),
        initialBalance: options.initialBalance > 0 && ibLow <= ibHigh ? { low: ibLow, high: ibHigh } : null,
      })
    }
    from = index
  }
  return profiles
}

/** TPO 的 POC（照 ATAS UpdateTpoPoc）：TPO 最多的那一行；并列时取离轮廓中间（最高最低行的正中）最近的，再一样取高的。 */
export function tpoPoc(rows: readonly TpoRow[]): number {
  const middle = (rows[0].key + rows[rows.length - 1].key) / 2
  let best = rows[0]
  for (const row of rows) {
    const count = row.blocks.length
    const most = best.blocks.length
    if (count < most) continue
    const distance = Math.abs(row.key - middle)
    const bestDistance = Math.abs(best.key - middle)
    if (count === most && (distance > bestDistance || (distance === bestDistance && row.key < best.key))) continue
    best = row
  }
  return best.key
}

/**
 * TPO 的价值区（照 ATAS GetTpoValueArea）：从 POC 起，每次比上面两行与下面两行的 TPO 数（到轮廓边上就少算几行，空行算 0），
 * 加多的那边（一样多加上面），加到够 share 为止；两边都到头时停。返回最低、最高的行号。
 */
export function tpoValueArea(rows: readonly TpoRow[], poc: number, share: number): { low: number; high: number } {
  const counts = new Map(rows.map((row) => [row.key, row.blocks.length]))
  const bottom = rows[0].key
  const top = rows[rows.length - 1].key
  let total = 0
  for (const row of rows) total += row.blocks.length
  const target = total * share
  let sum = counts.get(poc) ?? 0
  let high = poc
  let low = poc
  /** 从 edge 往 step 方向走最多两行（不过 limit）：走到的行号、几行、TPO 数。 */
  const pair = (edge: number, limit: number, step: 1 | -1) => {
    let key = edge
    let count = 0
    let levels = 0
    for (let k = 0; k < 2 && (step > 0 ? key + 1 <= limit : key - 1 >= limit); k++) {
      key += step
      levels++
      count += counts.get(key) ?? 0
    }
    return { key, count, levels }
  }
  while (sum < target && (high < top || low > bottom)) {
    const up = pair(high, top, 1)
    const down = pair(low, bottom, -1)
    if (up.count >= down.count && up.levels > 0) {
      sum += up.count
      high = up.key
    } else if (down.levels > 0) {
      sum += down.count
      low = down.key
    } else break
  }
  return { low, high }
}

/** 第 block 块的字母：A–Z 再 a–z，用完从 A 再来。 */
export const tpoLetter = (block: number) => {
  const at = ((block % 52) + 52) % 52
  return String.fromCharCode(at < 26 ? 65 + at : 97 + at - 26)
}
