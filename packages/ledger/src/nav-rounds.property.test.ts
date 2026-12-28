// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { buildDailyNav, type DayClose, type NavFill, type NavInput } from './daily-nav.ts'
import { dec, ZERO, type Dec } from './num.ts'
import type { FillIn, SpecIn } from './pairing.ts'
import { fifoRounds, roundStats } from './rounds.ts'
import type { Fee } from './types.ts'

// FIFO 回合与每日定版净值的性质测试（#2728，fast-check）。起点刻意从不正常的状态开始：期初持仓（kind: 'opening'）、
// 平的比持仓多（现货卖超）、反手、非零手续费（含现货买入按基础币扣的手续费）、收盘后才补记或删掉的成交。
// 对拍的「逐笔算」是这里另写的一份最简单的先进先出（不分摊费用、不复用 pairing.ts），只管数量和毛盈亏。

const day = (index: number) => `2026-03-${String(index + 2).padStart(2, '0')}`
const SETTLE0 = Date.UTC(2026, 2, 2, 7, 5)
const DAY = 86_400_000

const SPECS: SpecIn[] = [
  { kind: 'linear', base: 'X', quote: 'USDT', tickSize: '0.01', contractSize: '1', allowShort: true },
  { kind: 'linear', base: 'X', quote: 'USDT', tickSize: '0.01', contractSize: '0.01', allowShort: true },
  { kind: 'spot', base: 'BTC', quote: 'USDT', tickSize: '0.01', contractSize: '1', allowShort: false },
]

type RawFill = { side: 'buy' | 'sell'; qty: number; price: number; fee: 'none' | 'quote' | 'base'; feeTenths: number }

const rawFill = fc.record({
  side: fc.constantFrom<'buy' | 'sell'>('buy', 'sell'),
  // 数量 0.1 – 5.0，价格 0.01 – 500.00：小数要出现，免得只测到整数
  qty: fc.integer({ min: 1, max: 50 }),
  price: fc.integer({ min: 1, max: 50_000 }),
  fee: fc.constantFrom<'none' | 'quote' | 'base'>('none', 'quote', 'base'),
  feeTenths: fc.integer({ min: 1, max: 9 }),
})

function toFills(raw: readonly RawFill[], spec: SpecIn, opening: RawFill | null): FillIn[] {
  const all = opening ? [{ ...opening, side: 'buy' as const }, ...raw] : raw
  return all.map((item, index) => {
    const qty = dec(String(item.qty)).div(10)
    const price = dec(String(item.price)).div(100)
    const fees: Fee[] = []
    // 基础币手续费只在现货买入时有意义（pairing.ts 的 prepare），别的情况落回计价币；手续费都不到数量的十分之一
    if (item.fee === 'base' && spec.kind === 'spot' && item.side === 'buy')
      fees.push({ kind: 'commission', amount: qty.times(item.feeTenths).div(1000).toFixed(), currency: spec.base })
    else if (item.fee !== 'none')
      fees.push({
        kind: 'commission',
        amount: qty.times(price).times(item.feeTenths).div(10_000).toFixed(),
        currency: spec.quote,
      })
    return {
      id: `f${index}`,
      kind: opening && index === 0 ? 'opening' : 'fill',
      side: item.side,
      qty: qty.toFixed(),
      price: price.toFixed(),
      time: 1000 + index * 1000,
      seq: index,
      fees: opening && index === 0 ? [] : fees,
    }
  })
}

/** 到手数量：现货买入、手续费按基础币扣的，减掉手续费（规则同 pairing.ts 的 prepare，这里另写一遍）。 */
function netQty(fill: FillIn, spec: SpecIn): Dec {
  const qty = dec(fill.qty)
  if (spec.kind !== 'spot' || fill.side !== 'buy' || fill.kind !== 'fill') return qty
  const base = fill.fees.filter((fee) => fee.currency === spec.base).reduce((sum, fee) => sum.plus(fee.amount), ZERO)
  return base.gt(0) && base.lt(qty) ? qty.minus(base) : qty
}

/** 最简单的先进先出：只记数量与价格，返回平掉的数量、配不上的数量、毛盈亏、还剩的有符号持仓。 */
function oracle(fills: readonly FillIn[], spec: SpecIn) {
  const lots: { qty: Dec; price: Dec }[] = []
  let direction = 0
  let closed = ZERO
  let unmatched = ZERO
  let gross = ZERO
  const size = dec(spec.contractSize)
  for (const fill of fills) {
    let left = netQty(fill, spec)
    const price = dec(fill.price)
    const sign = fill.side === 'buy' ? 1 : -1
    if (direction !== 0 && sign !== direction) {
      while (left.gt(0) && lots.length > 0) {
        const lot = lots[0]
        const take = left.lt(lot.qty) ? left : lot.qty
        gross = gross.plus(price.minus(lot.price).times(take).times(size).times(direction))
        closed = closed.plus(take)
        lot.qty = lot.qty.minus(take)
        left = left.minus(take)
        if (lot.qty.isZero()) lots.shift()
      }
      if (lots.length === 0) direction = 0
    }
    if (left.isZero()) continue
    const canOpen = sign > 0 || spec.allowShort
    if (direction === 0 && !canOpen) {
      unmatched = unmatched.plus(left)
      continue
    }
    if (direction === 0 || sign === direction) {
      direction = sign
      lots.push({ qty: left, price })
    } else unmatched = unmatched.plus(left)
  }
  const position = lots.reduce((sum, lot) => sum.plus(lot.qty), ZERO).times(direction)
  return { closed, unmatched, gross, position }
}

const scenario = fc.record({
  spec: fc.constantFrom(...SPECS),
  raw: fc.array(rawFill, { minLength: 1, maxLength: 24 }),
  opening: fc.option(rawFill, { nil: null }),
})

const sumDec = (values: readonly Dec[]) => values.reduce((sum, value) => sum.plus(value), ZERO)
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10)

describe('FIFO 回合：性质', () => {
  it('回合数量之和 = 平仓成交的数量之和（逐笔先进先出对拍）；配不上的单列', () => {
    fc.assert(
      fc.property(scenario, ({ spec, raw, opening }) => {
        const fills = toFills(raw, spec, opening)
        const result = fifoRounds(fills, spec, 'X', utcDay)
        const want = oracle(fills, spec)
        expect(sumDec(result.rounds.map((round) => round.qty)).toFixed()).toBe(want.closed.toFixed())
        expect(sumDec(result.unmatched.map((match) => dec(match.qty))).toFixed()).toBe(want.unmatched.toFixed())
        const left = sumDec(result.openLots.map((lot) => dec(lot.qty).times(lot.direction === 'long' ? 1 : -1)))
        expect(left.toFixed()).toBe(want.position.toFixed())
      }),
      { numRuns: 300 },
    )
  })

  it('回合毛盈亏之和 = 逐笔算出的总已实现盈亏；每个回合 净 = 毛 − 开仓费 − 平仓费', () => {
    fc.assert(
      fc.property(scenario, ({ spec, raw, opening }) => {
        const fills = toFills(raw, spec, opening)
        const result = fifoRounds(fills, spec, 'X', utcDay)
        const gross = sumDec(result.rounds.map((round) => round.gross))
        // 十进制除法（拆批分摊）只在费用上有尾差，毛盈亏是乘法，逐分相等
        expect(gross.toFixed(10)).toBe(oracle(fills, spec).gross.toFixed(10))
        for (const round of result.rounds)
          expect(round.net.eq(round.gross.minus(round.openFee).minus(round.closeFee))).toBe(true)
        const stats = roundStats(result.rounds)
        expect(stats.net.eq(stats.gross.minus(stats.fees))).toBe(true)
        expect(stats.wins + stats.losses + stats.breakeven).toBe(result.rounds.length)
        expect(stats.maxLossStreak).toBeLessThanOrEqual(stats.losses)
      }),
      { numRuns: 300 },
    )
  })

  it('费用守恒：最后平到空仓时，回合分到的开平仓费 + 配不上那段的费 = 全部手续费（基础币的折成计价币）', () => {
    fc.assert(
      fc.property(scenario, ({ spec, raw, opening }) => {
        const fills = toFills(raw, spec, opening)
        const position = oracle(fills, spec).position
        if (!position.isZero())
          fills.push({
            id: 'flat',
            kind: 'fill',
            side: position.gt(0) ? 'sell' : 'buy',
            qty: position.abs().toFixed(),
            price: '1.23',
            time: 999_999,
            seq: 999,
            fees: [{ kind: 'commission', amount: '0.07', currency: spec.quote }],
          })
        const result = fifoRounds(fills, spec, 'X', utcDay)
        expect(result.openLots).toEqual([])
        let total = ZERO
        for (const fill of fills)
          for (const fee of fill.fees)
            total = total.plus(
              fee.currency === spec.base && netQty(fill, spec).lt(fill.qty)
                ? dec(fee.amount).times(fill.price)
                : fee.amount,
            )
        const split = sumDec(result.rounds.map((round) => round.openFee.plus(round.closeFee)))
        const unmatched = sumDec(
          result.unmatched.flatMap((match) =>
            match.fees.filter((fee) => fee.currency === spec.quote).map((fee) => dec(fee.amount)),
          ),
        )
        expect(split.plus(unmatched).toFixed(12)).toBe(total.toFixed(12))
      }),
      { numRuns: 300 },
    )
  })

  it('批次消耗：同一批次的回合拿走的合计不超过原量，剩余单调减、不为负', () => {
    fc.assert(
      fc.property(scenario, ({ spec, raw, opening }) => {
        const result = fifoRounds(toFills(raw, spec, opening), spec, 'X', utcDay)
        const taken = new Map<string, Dec>()
        for (const round of result.rounds) {
          const sum = (taken.get(round.openId) ?? ZERO).plus(round.qty)
          taken.set(round.openId, sum)
          expect(round.lotLeft.gte(0)).toBe(true)
          expect(round.lotLeft.eq(round.lotQty.minus(sum))).toBe(true)
        }
      }),
      { numRuns: 200 },
    )
  })
})

// 净值：四个交易日，一个线性品种，每笔成交随机落在某一天收盘前，随机地「收盘后才补记」或「之后删掉」
const navScenario = fc.record({
  raw: fc.array(
    fc.record({
      fill: rawFill,
      day: fc.integer({ min: 0, max: 3 }),
      late: fc.integer({ min: 0, max: 4 }),
      removed: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
    }),
    { minLength: 1, maxLength: 12 },
  ),
  closes: fc.array(fc.integer({ min: 1, max: 50_000 }), { minLength: 4, maxLength: 4 }),
})

const SPEC = SPECS[0]

function navInputOf(
  raw: (typeof navScenario extends fc.Arbitrary<infer T> ? T : never)['raw'],
  closes: number[],
): NavInput {
  const fills: NavFill[] = toFills(
    raw.map((item) => item.fill),
    SPEC,
    null,
  ).map((fill, index) => {
    const item = raw[index]
    const time = SETTLE0 + item.day * DAY - 3_600_000 + index
    // late = 0：当场记进台账；1..4：在之后第 late 天收盘后一小时才补记（可能晚于 asOf，那就是还没记进来）
    const recordedAt = item.late === 0 ? time : SETTLE0 + (item.day + item.late - 1) * DAY + 3_600_000
    const removedAt = item.removed === null ? null : recordedAt + item.removed * DAY + 60_000
    return { ...fill, time, seq: index, recordedAt, removedAt }
  })
  const dayCloses: DayClose[] = closes.map((close, index) => ({
    day: day(index),
    settleAt: SETTLE0 + index * DAY,
    close: dec(String(close)).div(100).toFixed(),
  }))
  return {
    currency: 'USDT',
    initialCash: '100000',
    start: SETTLE0 - DAY / 2,
    asOf: SETTLE0 + 3 * DAY + 7_200_000,
    yearDays: 365,
    instruments: [{ instrument: 'X', spec: SPEC, fills, closes: dayCloses }],
    benchmark: null,
  }
}

/** 台账在 at 这一刻的样子：只留那时已记进来、没删的成交，去掉记账时刻（按「都是当场记的」再算一遍）。 */
function ledgerAt(input: NavInput, at: number): NavInput {
  return {
    ...input,
    instruments: input.instruments.map((item) => ({
      ...item,
      fills: item.fills
        .filter((fill) => (fill.recordedAt ?? 0) <= at && (fill.removedAt == null || fill.removedAt > at))
        .map(({ recordedAt: _r, removedAt: _d, ...fill }) => fill),
    })),
  }
}

describe('每日定版净值：只追加、冲正', () => {
  it('定版值 = 只用收盘那一刻台账里有的成交算的净值；现值 = 用现在台账算的净值', () => {
    fc.assert(
      fc.property(navScenario, ({ raw, closes }) => {
        const input = navInputOf(raw, closes)
        const series = buildDailyNav(input)
        const now = buildDailyNav(ledgerAt(input, input.asOf))
        series.points.forEach((point, index) => {
          const then = buildDailyNav(ledgerAt(input, point.time)).points[index]
          expect(point.settledNav?.toFixed() ?? null, `${point.day} 定版值`).toBe(then.nav?.toFixed() ?? null)
          expect(point.nav?.toFixed() ?? null, `${point.day} 现值`).toBe(now.points[index].nav?.toFixed() ?? null)
        })
      }),
      { numRuns: 150 },
    )
  })

  it('冲正首尾相接：第一条的原值是定版值，每条的原值是上一条的新值，最后一条的新值是现值；每条都真改了值', () => {
    fc.assert(
      fc.property(navScenario, ({ raw, closes }) => {
        const series = buildDailyNav(navInputOf(raw, closes))
        for (const point of series.points) {
          let previous = point.settledNav
          let at = point.time
          for (const correction of point.corrections) {
            expect(correction.at).toBeGreaterThan(at)
            expect(correction.previous?.toFixed() ?? null).toBe(previous?.toFixed() ?? null)
            expect(correction.nav?.toFixed() ?? null).not.toBe(correction.previous?.toFixed() ?? null)
            previous = correction.nav
            at = correction.at
          }
          expect(previous?.toFixed() ?? null).toBe(point.nav?.toFixed() ?? null)
        }
        expect(series.summary.correctedDays).toBe(series.points.filter((point) => point.corrections.length > 0).length)
      }),
      { numRuns: 150 },
    )
  })

  it('只追加：时间往后走、再补记一笔收盘前成交的成交，已有的定版值一个都不变，已有的冲正是新冲正列表的前缀', () => {
    fc.assert(
      fc.property(navScenario, rawFill, fc.integer({ min: 0, max: 2 }), ({ raw, closes }, extra, at) => {
        const input = navInputOf(raw, closes)
        const before = buildDailyNav(input)
        const time = SETTLE0 + at * DAY - 1_800_000
        const late: NavFill = {
          ...toFills([extra], SPEC, null)[0],
          id: 'late',
          time,
          seq: 999,
          // 比台账里已有的任何一次变化都晚（只追加说的是往后加，不是插到过去）
          recordedAt: input.asOf + 30 * DAY - 60_000,
        }
        const after = buildDailyNav({
          ...input,
          asOf: input.asOf + 30 * DAY,
          instruments: input.instruments.map((item) => ({ ...item, fills: [...item.fills, late] })),
        })
        expect(after.points.map((point) => point.settledNav?.toFixed() ?? null)).toEqual(
          before.points.map((point) => point.settledNav?.toFixed() ?? null),
        )
        // 已有的冲正原样留着，新的追加在后面
        after.points.forEach((point, index) => {
          const old = before.points[index].corrections
          expect(point.corrections.slice(0, old.length).map((c) => c.at)).toEqual(old.map((c) => c.at))
        })
      }),
      { numRuns: 150 },
    )
  })

  it('最大回撤区间：峰在谷之前，回到峰值的那天在谷之后；年化与累计收益同号', () => {
    fc.assert(
      fc.property(navScenario, ({ raw, closes }) => {
        const { summary } = buildDailyNav(navInputOf(raw, closes))
        const range = summary.maxDrawdownRange
        if (range) {
          if (range.peak) expect(range.peak.time).toBeLessThan(range.trough.time)
          if (range.recovered) expect(range.recovered.time).toBeGreaterThan(range.trough.time)
          expect(summary.maxDrawdownRatio!).toBeLessThan(0)
        }
        if (summary.annualized !== null && summary.navReturn !== null && summary.navReturn !== 0)
          expect(Math.sign(summary.annualized)).toBe(Math.sign(summary.navReturn))
      }),
      { numRuns: 150 },
    )
  })
})
