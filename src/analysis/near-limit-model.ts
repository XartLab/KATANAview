// SPDX-License-Identifier: AGPL-3.0-only
import { NEAR_WINDOW, readNearTrail } from '@katanaview/market/cn-near-limit'
import { flagsOf } from '@katanaview/market/rules'
import type { TableRow } from './table-rows'

// 「快要封板的票」（#2453、#3124）的算法：某一分钟谁离涨停在门槛以内、今天到过这么近的后来碰没碰到板。只算，不画。

export { NEAR_WINDOW }
/** 门槛能拖的范围与一格（%）。 */
export const WITHIN = { min: 0.2, max: NEAR_WINDOW, step: 0.1 } as const
/** 往回看几分钟算「在靠近」；尾巴画的也是这一段。 */
export const TAIL = 5
/** 量能看最近几分钟。 */
const BURST = 3
/** 刚封上：几分钟以内。 */
const JUST = 10

export type NearTier = 0 | 1 | 2 | 3
export type NearPick = { within: number; tier: NearTier; st: boolean; wide: boolean }
export const NEAR_PICK: NearPick = { within: 1.5, tier: 0, st: false, wide: true }

export type NearStock = {
  code: string
  name: string
  /** 今天封住就是几板；昨日涨停池没取到是 null。 */
  tier: number | null
  st: boolean
  /** 涨跌幅限制 20% 以上的。 */
  wide: boolean
  /** 每一分钟（0–240）离涨停还差多少（%）；null 是还远或者还没有数。 */
  gaps: readonly (number | null)[]
  /** 每一分钟为止的成交额（元）。 */
  sums: readonly (number | null)[]
}

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 数据集的行 → 每分钟都有数的票；end 是数据到哪一分钟。 */
export function nearStocks(rows: readonly TableRow[], end: number): NearStock[] {
  return rows.flatMap((row) => {
    const trail = readNearTrail(row.trail)
    const code = row.symbol
    if (typeof code !== 'string' || trail.length === 0) return []
    const name = typeof row.name === 'string' ? row.name : code
    const gaps: (number | null)[] = []
    const sums: (number | null)[] = []
    let next = 0
    for (let m = 0; m <= end; m++) {
      while (next < trail.length && trail[next]![0] <= m) next++
      const point = trail[next - 1]
      gaps.push(point ? point[1] : null)
      sums.push(point ? point[2] : null)
    }
    const streak = numberOf(row.prevStreak)
    return [
      {
        code,
        name,
        tier: streak === null ? null : streak + 1,
        st: flagsOf(name).length > 0,
        wide: (numberOf(row.limitPercent) ?? 10) > 10,
        gaps,
        sums,
      },
    ]
  })
}

export const nearPicked = (stock: NearStock, pick: NearPick): boolean =>
  (pick.st || !stock.st) &&
  (pick.wide || !stock.wide) &&
  (pick.tier === 0 || (stock.tier !== null && (pick.tier === 3 ? stock.tier >= 3 : stock.tier === pick.tier)))

export type NearRow = {
  stock: NearStock
  gap: number
  /** 几分钟前离涨停多远；那时还远、或刚开盘的是 null。 */
  from: number | null
  /** 近 3 分钟每分钟的成交额是今天到那时平均每分钟的几倍；算不了是 null。 */
  burst: number | null
  /** 在这之前碰过板。 */
  touched: boolean
  /** 在门槛以内。 */
  on: boolean
  /** 这一分钟以后：第一次碰板是第几分钟（没有是 null）、到最后还在不在板上。 */
  later: { hit: number | null; held: boolean }
}

export type NearMoment = {
  rows: readonly NearRow[]
  /** 门槛以内的有几只，其中碰过板的有几只。 */
  on: number
  again: number
  /** 最近几分钟刚封上的，新的在前。 */
  just: readonly { stock: NearStock; minute: number }[]
  /** 到这一分钟为止，今天到过这么近的：几只、碰到板的几只、这时在板上的几只。开盘就在板上的不算，追不到。 */
  came: { count: number; hit: number; held: number }
}

function burstAt({ sums }: NearStock, m: number): number | null {
  const from = m - BURST
  const [now, then] = [sums[m], sums[from]]
  if (from < 1 || now == null || then == null || !(then > 0)) return null
  return (now - then) / BURST / (then / (from + 1))
}

export function nearAt(stocks: readonly NearStock[], m: number, within: number): NearMoment {
  const rows: NearRow[] = []
  const just: { stock: NearStock; minute: number }[] = []
  const came = { count: 0, hit: 0, held: 0 }
  for (const stock of stocks) {
    const { gaps } = stock
    const gap = gaps[m] ?? null
    const before = gaps.slice(0, m + 1)
    const touched = before.includes(0)
    if (gaps[0] !== 0 && before.some((value) => value !== null && value <= within)) {
      came.count++
      if (touched) came.hit++
      if (gap === 0) came.held++
    }
    if (gap === 0) {
      let minute = m
      while (minute > 0 && gaps[minute - 1] === 0) minute--
      if (minute > 0 && m - minute < JUST) just.push({ stock, minute })
      continue
    }
    if (gap === null || gap > NEAR_WINDOW) continue
    const hit = gaps.indexOf(0, m + 1)
    rows.push({
      stock,
      gap,
      from: m >= TAIL ? (gaps[m - TAIL] ?? null) : null,
      burst: burstAt(stock, m),
      touched,
      on: gap <= within,
      later: { hit: hit < 0 ? null : hit, held: gaps.at(-1) === 0 },
    })
  }
  rows.sort((a, b) => a.gap - b.gap || (a.stock.code < b.stock.code ? -1 : 1))
  just.sort((a, b) => b.minute - a.minute)
  const near = rows.filter((row) => row.on)
  return { rows, on: near.length, again: near.filter((row) => row.touched).length, just, came }
}

/** 每一分钟门槛以内有几只。 */
export const nearCurve = (stocks: readonly NearStock[], end: number, within: number): number[] =>
  Array.from({ length: end + 1 }, (_, m) =>
    stocks.reduce((sum, { gaps }) => {
      const gap = gaps[m] ?? null
      return sum + (gap !== null && gap > 0 && gap <= within ? 1 : 0)
    }, 0),
  )

/** 门槛对齐到一格，不出界。 */
export const snapWithin = (value: number): number =>
  Math.min(WITHIN.max, Math.max(WITHIN.min, Math.round(value * 10) / 10))

export function nearPickOf(params: Record<string, unknown>): NearPick {
  const { within, tier, st, wide } = params
  return {
    within: typeof within === 'number' && Number.isFinite(within) ? snapWithin(within) : NEAR_PICK.within,
    tier: tier === 1 || tier === 2 || tier === 3 ? tier : 0,
    st: typeof st === 'boolean' ? st : NEAR_PICK.st,
    wide: typeof wide === 'boolean' ? wide : NEAR_PICK.wide,
  }
}
