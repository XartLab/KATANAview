// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyAlertAction,
  averageComplete,
  createWatch,
  findTriggers,
  rebuildAverage,
  type AlertBook,
  type PriceAlert,
  type Tick,
} from './index.ts'

// 日涨跌幅（相对昨收）与分时价穿越均价两类告警（#2719）的不变量，用 fast-check 随机生成逐笔检查。
// 参照模型在测试里按定义逐笔重算（不调实现）：涨跌幅 = (价 − 昨收) ÷ 昨收 × 100；分时均价 = 当天 Σ价 × 量 ÷ Σ量，
// 穿越按走完的一分钟判：那一分钟最后一笔的价 ≥ 那一刻的均价算上方，跟上一个走完的分钟比换了边就是穿越，在下一分钟的第一笔报出来。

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

/** 一串逐笔：价在 9 到 11 之间（两位小数），量 1 到 1000，相邻两笔隔 1 到 40 秒（一分钟里几笔到几十笔）；dayBreak 处跨到第二天。 */
const ticksArb = fc
  .record({
    prices: fc.array(fc.integer({ min: 900, max: 1100 }), { minLength: 2, maxLength: 200 }),
    sizes: fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 200, maxLength: 200 }),
    gaps: fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 200, maxLength: 200 }),
    dayBreak: fc.integer({ min: 0, max: 250 }),
  })
  .map(({ prices, sizes, gaps, dayBreak }) => {
    let time = START
    return prices.map((cents, index): Tick => {
      time += gaps[index] * 1000
      return { time: time + (index >= dayBreak ? DAY : 0), price: cents / 100, size: sizes[index] }
    })
  })

/** 当天从第一笔起都看得到的 watch：用空的当日历史补齐（这串逐笔就是当天开盘以来的全部）。 */
function readyWatch(ticks: readonly Tick[]) {
  const watch = createWatch()
  rebuildAverage(watch, Math.floor(ticks[0].time / DAY), [], [], true)
  return watch
}

/** 逐笔喂（每笔一批，免得同一批只记第一次），返回触发的那几笔的序号。 */
function fireIndexes(
  rule: PriceAlert,
  ticks: readonly Tick[],
  prevClose: number | null = null,
  watch = readyWatch(ticks),
): number[] {
  watch.prevClose = prevClose
  const hits: number[] = []
  ticks.forEach((tick, index) => {
    if (findTriggers([rule], rule.symbol, watch, [tick]).length) hits.push(index)
  })
  return hits
}

/** 参照：按走完的一分钟判，返回报出上穿（up）、下穿（down）的那几笔的序号（下一分钟的第一笔），以及走完的那一分钟的收盘。 */
function referenceFlips(ticks: readonly Tick[]) {
  const up: number[] = []
  const down: number[] = []
  const closes: Tick[] = []
  let day = Number.NaN
  let pv = 0
  let volume = 0
  let side: boolean | null = null
  ticks.forEach((tick, index) => {
    const previous = ticks[index - 1]
    if (previous && Math.floor(previous.time / 60_000) !== Math.floor(tick.time / 60_000)) {
      const above = previous.price >= pv / volume
      if (side !== null && side !== above) {
        ;(above ? up : down).push(index)
        closes.push(previous)
      }
      side = above
    }
    if (Math.floor(tick.time / DAY) !== day) {
      day = Math.floor(tick.time / DAY)
      pv = 0
      volume = 0
      side = null
    }
    pv += tick.price * tick.size!
    volume += tick.size!
  })
  return { up, down, closes }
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

  it('同一天里两次上穿之间一定有一次下穿；记下的是走完的那一分钟的收盘', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        const up = fireIndexes(alert({ condition: 'avgAbove' }), ticks)
        const down = fireIndexes(alert({ condition: 'avgBelow' }), ticks)
        const day = (index: number) => Math.floor(ticks[index].time / DAY)
        for (let k = 1; k < up.length; k++)
          if (day(up[k] - 1) === day(up[k - 1] - 1)) expect(down.some((d) => d > up[k - 1] && d < up[k])).toBe(true)
        // 触发记录的时刻与价是那一分钟最后一笔的。
        const watch = readyWatch(ticks)
        const hits = ticks.flatMap((tick) => findTriggers([alert({ condition: 'avgAbove' })], 'X.SIM', watch, [tick]))
        const { up: ref, closes } = referenceFlips(ticks)
        const all = [...referenceFlips(ticks).up, ...referenceFlips(ticks).down].sort((a, b) => a - b)
        expect(hits.map(({ at, last }) => ({ at, last }))).toEqual(
          ref.map((index) => {
            const close = closes[all.indexOf(index)]
            return { at: close.time, last: close.price }
          }),
        )
      }),
    )
  })

  it('「一次」的上穿只触发一次', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        let book: AlertBook = { alerts: [alert({ condition: 'avgAbove', repeat: 'once' })], log: [] }
        const watch = readyWatch(ticks)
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

describe('当日均价不完整时不判（#2725 评审）', () => {
  it('盘中才开始盯、没补当天历史：当天一次也不报；跨过日界以后，新的一天照常报', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        const first = Math.floor(ticks[0].time / DAY)
        const watch = createWatch()
        expect(averageComplete(watch)).toBe(false)
        const got = fireIndexes(alert({ condition: 'avgAbove' }), ticks, null, watch)
        // 只有走完的那一分钟落在第二天的才报（第一天最后一分钟在第二天第一笔时才走完，它仍属第一天，不报）。
        const want = referenceFlips(ticks).up.filter((index) => Math.floor(ticks[index - 1].time / DAY) !== first)
        expect(got).toEqual(want)
      }),
    )
  })

  it('用当天开盘以来的逐笔补齐后再接着盯，跟从开盘一直盯着报的一样', () => {
    fc.assert(
      fc.property(ticksArb, fc.integer({ min: 1, max: 199 }), (ticks, cut) => {
        const first = Math.floor(ticks[0].time / DAY)
        const sameDay = ticks.findIndex((tick) => Math.floor(tick.time / DAY) !== first)
        const k = Math.min(cut, sameDay === -1 ? ticks.length - 1 : sameDay, ticks.length - 1)
        if (k < 1) return
        const rule = alert({ condition: 'avgAbove' })
        const all = fireIndexes(rule, ticks).filter((index) => index >= k)
        const watch = createWatch()
        rebuildAverage(watch, first, ticks.slice(0, k), [], true)
        watch.last = ticks[k - 1].price
        const rest = fireIndexes(rule, ticks.slice(k), null, watch).map((index) => index + k)
        expect(rest).toEqual(all)
      }),
    )
  })

  it('补的历史被数据源截断（complete 传 false）：当天不报', () => {
    fc.assert(
      fc.property(ticksArb, (ticks) => {
        const first = Math.floor(ticks[0].time / DAY)
        const watch = createWatch()
        rebuildAverage(watch, first, [], [], false)
        const got = fireIndexes(alert({ condition: 'avgBelow' }), ticks, null, watch)
        expect(got.every((index) => Math.floor(ticks[index - 1].time / DAY) !== first)).toBe(true)
      }),
    )
  })
})

describe('分时均价告警按穿越发生的时刻判生效（#2725 评审）', () => {
  it('生效之前那一分钟的穿越不报；报出的时刻都不早于生效时刻', () => {
    fc.assert(
      fc.property(ticksArb, fc.integer({ min: 0, max: 4000 }), (ticks, offset) => {
        const armedAt = START + offset * 1000
        const rule = alert({ condition: 'avgAbove', armedAt, createdAt: armedAt })
        const watch = readyWatch(ticks)
        const hits = ticks.flatMap((tick) => findTriggers([rule], 'X.SIM', watch, [tick]))
        const { up, down, closes } = referenceFlips(ticks)
        const order = [...up, ...down].sort((a, b) => a - b)
        const want = up.map((index) => closes[order.indexOf(index)].time).filter((time) => time >= armedAt)
        expect(hits.map((hit) => hit.at)).toEqual(want)
        expect(hits.every((hit) => hit.at >= armedAt)).toBe(true)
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
