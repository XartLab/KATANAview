// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { applyAlertAction, createWatch, findTriggers, type AlertBook, type PriceAlert, type Tick } from './index.ts'

// 日涨跌幅（相对昨收）与分时价穿越均价两类告警（#2719）的不变量，用 fast-check 随机生成逐笔检查。
// 参照模型在测试里按定义逐笔重算（不调实现）：涨跌幅 = (价 − 昨收) ÷ 昨收 × 100；分时均价 = 当天 Σ价 × 量 ÷ Σ量，价 ≥ 均价算上方。

const DAY = 86_400_000
const START = Date.UTC(2026, 11, 7, 1, 30)

const alert = (patch: Partial<PriceAlert>): PriceAlert => ({
  id: 'a',
  symbol: 'X.SIM',
  condition: 'avgAbove',
  price: 0,
  upper: null,
  window: null,
  repeat: 'every',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: START - 1000,
  armedAt: START - 1000,
  triggeredAt: null,
  ...patch,
})

/** 一串逐笔：价在 9 到 11 之间（两位小数），量 1 到 1000，时间一秒一笔；dayBreak 处跨到第二天。 */
const ticksArb = fc
  .record({
    prices: fc.array(fc.integer({ min: 900, max: 1100 }), { minLength: 2, maxLength: 120 }),
    sizes: fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 120, maxLength: 120 }),
    dayBreak: fc.integer({ min: 0, max: 150 }),
  })
  .map(({ prices, sizes, dayBreak }) =>
    prices.map((cents, index): Tick => ({
      time: START + index * 1000 + (index >= dayBreak ? DAY : 0),
      price: cents / 100,
      size: sizes[index],
    })),
  )

/** 逐笔喂（每笔一批，免得同一批只记第一次），返回触发的那几笔的序号。 */
function fireIndexes(rule: PriceAlert, ticks: readonly Tick[], prevClose: number | null = null): number[] {
  const watch = createWatch()
  watch.prevClose = prevClose
  const hits: number[] = []
  ticks.forEach((tick, index) => {
    if (findTriggers([rule], rule.symbol, watch, [tick]).length) hits.push(index)
  })
  return hits
}

/** 参照：每一笔在均价的哪一边（当天重算），以及由下到上（up）、由上到下（down）的那几笔。当天第一笔不算穿越。 */
function referenceFlips(ticks: readonly Tick[]) {
  const up: number[] = []
  const down: number[] = []
  let day = Number.NaN
  let pv = 0
  let volume = 0
  let side: boolean | null = null
  ticks.forEach((tick, index) => {
    if (Math.floor(tick.time / DAY) !== day) {
      day = Math.floor(tick.time / DAY)
      pv = 0
      volume = 0
      side = null
    }
    pv += tick.price * tick.size!
    volume += tick.size!
    const above = tick.price >= pv / volume
    if (side === false && above) up.push(index)
    if (side === true && !above) down.push(index)
    side = above
  })
  return { up, down }
}

describe('分时价穿越均价告警的不变量', () => {
  it('上穿只在由下到上的那一笔触发，每次穿越触发一次（「每次」）', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        expect(fireIndexes(alert({ condition: 'avgAbove' }), ticks)).toEqual(referenceFlips(ticks).up)
        expect(fireIndexes(alert({ condition: 'avgBelow' }), ticks)).toEqual(referenceFlips(ticks).down)
      }),
    )
  })

  it('同一天里两次上穿之间一定有一次下穿；跨日后第一笔不触发', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        const up = fireIndexes(alert({ condition: 'avgAbove' }), ticks)
        const down = fireIndexes(alert({ condition: 'avgBelow' }), ticks)
        const day = (index: number) => Math.floor(ticks[index].time / DAY)
        for (let k = 1; k < up.length; k++)
          if (day(up[k]) === day(up[k - 1])) expect(down.some((d) => d > up[k - 1] && d < up[k])).toBe(true)
        for (const index of [...up, ...down]) expect(index > 0 && day(index - 1) === day(index)).toBe(true)
      }),
    )
  })

  it('「一次」的上穿只触发一次', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        let book: AlertBook = { alerts: [alert({ condition: 'avgAbove', repeat: 'once' })], log: [] }
        const watch = createWatch()
        let count = 0
        for (const tick of ticks) {
          const fired = findTriggers(book.alerts, 'X.SIM', watch, [tick])
          count += fired.length
          if (fired.length) book = { ...book, alerts: book.alerts.map((item) => ({ ...item, status: 'triggered' })) }
        }
        expect(count).toBe(Math.min(1, referenceFlips(ticks).up.length))
      }),
    )
  })

  it('没有成交量的推送（行情快照）算不出均价，不触发', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        const quotes = ticks.map(({ time, price }) => ({ time, price }))
        expect(fireIndexes(alert({ condition: 'avgAbove' }), quotes)).toEqual([])
      }),
    )
  })
})

describe('日涨跌幅（相对昨收）告警的不变量', () => {
  const pct = (price: number, prevClose: number) => ((price - prevClose) / prevClose) * 100

  it('上穿 X% 只在涨跌幅由低于 X 到不低于 X 的那一笔触发；下穿反过来', () => {
    fc.assert(
      fc.property(ticksArb, fc.integer({ min: -5, max: 5 }), (ticks, threshold) => {
        const prevClose = 10
        const up: number[] = []
        const down: number[] = []
        for (let index = 1; index < ticks.length; index++) {
          const [before, after] = [pct(ticks[index - 1].price, prevClose), pct(ticks[index].price, prevClose)]
          if (before < threshold && after >= threshold) up.push(index)
          if (before > threshold && after <= threshold) down.push(index)
        }
        expect(fireIndexes(alert({ condition: 'chgAbove', price: threshold }), ticks, prevClose)).toEqual(up)
        expect(fireIndexes(alert({ condition: 'chgBelow', price: threshold }), ticks, prevClose)).toEqual(down)
      }),
    )
  })

  it('高于 / 低于 X% 「每次」：每次由不成立变成立触发一次', () => {
    fc.assert(
      fc.property(ticksArb, fc.integer({ min: -5, max: 5 }), (ticks, threshold) => {
        const prevClose = 10
        const reference = (test: (value: number) => boolean) =>
          ticks.flatMap((tick, index) =>
            test(pct(tick.price, prevClose)) && (index === 0 || !test(pct(ticks[index - 1].price, prevClose)))
              ? [index]
              : [],
          )
        expect(fireIndexes(alert({ condition: 'chgGreater', price: threshold }), ticks, prevClose)).toEqual(
          reference((value) => value > threshold),
        )
        expect(fireIndexes(alert({ condition: 'chgLess', price: threshold }), ticks, prevClose)).toEqual(
          reference((value) => value < threshold),
        )
      }),
    )
  })

  it('没有昨收不判：涨跌幅类一次也不触发', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        for (const condition of ['chgGreater', 'chgLess', 'chgAbove', 'chgBelow'] as const)
          expect(fireIndexes(alert({ condition, price: 0 }), ticks, null)).toEqual([])
      }),
    )
  })
})

describe('新条件的校验', () => {
  const create = (patch: object) =>
    applyAlertAction(
      { alerts: [], log: [] },
      { type: 'create', symbol: 'X.SIM', condition: 'chgAbove', price: 3, ...patch },
      START,
      () => 'n1',
    )

  it('涨跌幅可以是负数和 0，不能到 -100 或更低', () => {
    expect(create({ price: -3 }).result.ok).toBe(true)
    expect(create({ price: 0 }).result.ok).toBe(true)
    expect(create({ price: -100 }).result).toEqual({
      ok: false,
      message: expect.objectContaining({ id: 'alerts.rule.badChange' }),
    })
    expect(create({ price: Number.NaN }).result.ok).toBe(false)
  })

  it('分时均价类不用价：存成 0', () => {
    const outcome = create({ condition: 'avgBelow', price: 123 })
    expect(outcome.result.ok).toBe(true)
    expect(outcome.book.alerts[0]).toMatchObject({ condition: 'avgBelow', price: 0, upper: null, window: null })
  })
})
