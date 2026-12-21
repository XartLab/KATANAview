// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyAlertAction,
  averageCrosses,
  createChangeWatch,
  decodeAlerts,
  findAverageTriggers,
  findChangeTriggers,
  recordAlerts,
  type AlertCondition,
  type MinuteBar,
  type PriceAlert,
} from './index.ts'

// 日涨跌幅（相对昨收）与分时均价穿越两类告警的不变量。参照模型在测试里按定义重算，不调实现。

const MINUTE = 60_000
const START = Date.UTC(2026, 11, 21, 1, 30)

const alert = (patch: Partial<PriceAlert>): PriceAlert => ({
  id: 'a',
  symbol: '600000.XSHG',
  condition: 'avgAbove',
  price: 0,
  upper: null,
  window: null,
  repeat: 'every',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: START,
  armedAt: START,
  triggeredAt: null,
  ...patch,
})

/** 价在 9 到 11 元之间，两位小数。 */
const cents = fc.integer({ min: 900, max: 1100 })
const barsArb = fc
  .array(
    fc.record({
      close: cents,
      up: fc.integer({ min: 0, max: 20 }),
      down: fc.integer({ min: 0, max: 20 }),
      volume: fc.nat(1000),
    }),
    {
      minLength: 1,
      maxLength: 60,
    },
  )
  .map((rows) =>
    rows.map(({ close, up, down, volume }, index): MinuteBar => ({
      time: START + index * MINUTE,
      high: (close + up) / 100,
      low: (close - down) / 100,
      close: close / 100,
      volume,
    })),
  )

describe('分时价穿越均价', () => {
  it('记下的穿越就是收盘换到均价另一边的那些分钟；上下交替，时刻是那一分钟走完', () => {
    fc.assert(
      fc.property(barsArb, (bars) => {
        const sides: { at: number; up: boolean }[] = []
        bars.forEach((bar, index) => {
          const upto = bars.slice(0, index + 1)
          const volume = upto.reduce((sum, item) => sum + item.volume, 0)
          if (volume === 0) return
          const average =
            upto.reduce((sum, item) => sum + ((item.high + item.low + item.close) / 3) * item.volume, 0) / volume
          if (Math.abs(bar.close - average) > 1e-7) sides.push({ at: bar.time + MINUTE, up: bar.close > average })
        })
        const expected = sides.filter((side, index) => index > 0 && side.up !== sides[index - 1]!.up)
        const crosses = averageCrosses(bars)
        expect(crosses.map(({ at, up }) => ({ at, up }))).toEqual(expected)
        crosses.forEach((cross, index) => index > 0 && expect(cross.up).not.toBe(crosses[index - 1]!.up))
      }),
    )
  })

  it('一字板：全天一个价，均价除出来有末位误差也不算穿越', () => {
    fc.assert(
      fc.property(
        cents,
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 2, maxLength: 240 }),
        (price, volumes) => {
          const at = price / 100
          const bars = volumes.map((volume, i) => ({ time: START + i * MINUTE, high: at, low: at, close: at, volume }))
          expect(averageCrosses(bars)).toEqual([])
        },
      ),
    )
  })

  it('每走完一分钟判一次，跟收盘后一次判完命中的一样；从中间断开再接上不重报、不漏报', () => {
    fc.assert(
      fc.property(
        barsArb,
        fc.constantFrom<AlertCondition>('avgAbove', 'avgBelow'),
        fc.nat(60),
        (bars, condition, gap) => {
          const log = (steps: readonly number[]) => {
            let book = { alerts: [alert({ condition })], log: [] as ReturnType<typeof recordAlerts>['log'] }
            let id = 0
            for (const step of steps)
              book = recordAlerts(
                book,
                findAverageTriggers(book.alerts, '600000.XSHG', averageCrosses(bars.slice(0, step))),
                [],
                () => `t${id++}`,
              )
            return book.log.map(({ at, last, reading }) => ({ at, last, reading }))
          }
          const every = bars.map((_, index) => index + 1)
          const whole = log([bars.length])
          expect(log(every)).toEqual(whole)
          expect(log(every.filter((step) => step < gap || step > gap + 10 || step === bars.length))).toEqual(whole)
          expect(whole).toHaveLength(
            averageCrosses(bars).filter((cross) => cross.up === (condition === 'avgAbove')).length,
          )
        },
      ),
    )
  })

  it('只认生效之后、到期之前的；仅一次的只记第一次', () => {
    fc.assert(
      fc.property(barsArb, fc.nat(60), fc.integer({ min: 1, max: 60 }), (bars, from, span) => {
        const armedAt = START + from * MINUTE
        const expiresAt = armedAt + span * MINUTE
        const once = alert({ armedAt, expiresAt, repeat: 'once' })
        const hits = findAverageTriggers([once], once.symbol, averageCrosses(bars))
        for (const hit of hits) expect(hit.at >= armedAt && hit.at < expiresAt).toBe(true)
        const book = recordAlerts({ alerts: [once], log: [] }, hits, [], () => 't')
        expect(book.log.map((item) => item.at)).toEqual(hits.slice(0, 1).map((hit) => hit.at))
      }),
    )
  })
})

describe('日涨跌幅（相对昨收）', () => {
  /** 逐条行情喂进去，返回触发的那几条的下标。 */
  const fired = (condition: AlertCondition, threshold: number, prices: readonly number[], prevClose?: number) => {
    const state = createChangeWatch()
    const rule = alert({ condition, price: threshold })
    return prices.flatMap((price, index) =>
      findChangeTriggers([rule], rule.symbol, state, {
        time: START + index * 1000,
        price: price / 100,
        day: '2026-12-21',
        opened: true,
        ...(prevClose === undefined ? {} : { prevClose }),
      }).length > 0
        ? [index]
        : [],
    )
  }
  const prices = fc.array(cents, { minLength: 1, maxLength: 80 })
  const threshold = fc.integer({ min: -90, max: 90 }).map((value) => value / 10)
  // 昨收 10.00 元：价差几分就是千分之几，用整数比，不受浮点影响。
  const reached = (price: number, percent: number) => price - 1000 - Math.round(percent * 10)

  it('上穿、下穿只在从一边到了另一边的那一条触发，第一条不算；正好到阈值算到了', () => {
    fc.assert(
      fc.property(prices, threshold, (list, percent) => {
        const crossed = (sign: 1 | -1) =>
          list.flatMap((price, index) =>
            index > 0 && sign * reached(list[index - 1]!, percent) < 0 && sign * reached(price, percent) >= 0
              ? [index]
              : [],
          )
        expect(fired('chgAbove', percent, list, 10)).toEqual(crossed(1))
        expect(fired('chgBelow', percent, list, 10)).toEqual(crossed(-1))
      }),
    )
  })

  it('高于、低于「每次」：由不成立变成立时触发', () => {
    fc.assert(
      fc.property(prices, threshold, (list, percent) => {
        const became = (sign: 1 | -1) =>
          list.flatMap((price, index) =>
            sign * reached(price, percent) > 0 && !(index > 0 && sign * reached(list[index - 1]!, percent) > 0)
              ? [index]
              : [],
          )
        expect(fired('chgGreater', percent, list, 10)).toEqual(became(1))
        expect(fired('chgLess', percent, list, 10)).toEqual(became(-1))
      }),
    )
  })

  it('没有昨收不判', () => {
    fc.assert(
      fc.property(prices, threshold, (list, percent) => {
        for (const condition of ['chgAbove', 'chgBelow', 'chgGreater', 'chgLess'] as const)
          expect(fired(condition, percent, list)).toEqual([])
      }),
    )
  })

  type Row = [price: number, prevClose: number, day: string, opened: boolean | null]
  /** 一条一条喂，返回每条触发时的涨跌幅（没触发是 null）。 */
  const readings = (condition: AlertCondition, rows: readonly Row[]) => {
    const state = createChangeWatch()
    const rule = alert({ condition, price: 3 })
    return rows.map(
      ([price, prevClose, day, opened], index) =>
        findChangeTriggers([rule], rule.symbol, state, { time: START + index * 1000, price, prevClose, day, opened })[0]
          ?.reading ?? null,
    )
  }
  const [MON, TUE] = ['2026-12-21', '2026-12-22']

  it('换日从头看：昨天 +5%、今天开在 +1%，不算下穿 3%；开在 +4% 的「高于 3%」要再报一次', () => {
    const gap = (open: number): Row[] => [
      [10.5, 10, MON, true],
      [open, 10.5, TUE, true],
    ]
    expect(readings('chgBelow', gap(10.61))).toEqual([null, null])
    expect(readings('chgGreater', gap(10.92))).toEqual([5, 4])
  })

  it('前一天平收、昨收没变也是新的一天：开盘跳到 +4% 不算上穿，之后回落再上来才算', () => {
    for (const opened of [true, null])
      expect(
        readings('chgAbove', [
          [10, 10, MON, opened],
          [10.4, 10, TUE, opened],
          [10.1, 10, TUE, opened],
          [10.4, 10, TUE, opened],
        ]),
      ).toEqual([null, null, null, 4])
  })

  it('不知道几点开市的场所：过了零点还是昨天那一条，不重报，也不拿它当新一天的起点', () => {
    expect(
      readings('chgGreater', [
        [10.5, 10, MON, null],
        [10.5, 10, TUE, null],
      ]),
    ).toEqual([5, null])
    expect(
      readings('chgAbove', [
        [10, 10, MON, null],
        [10, 10, TUE, null],
        [10.4, 10, TUE, null],
      ]),
    ).toEqual([null, null, null])
  })

  it('开市前昨收先换了：等开市再判，不重复报', () => {
    expect(
      readings('chgGreater', [
        [10.5, 10, MON, true],
        [10.92, 10.5, MON, false],
        [10.92, 10.5, TUE, true],
      ]),
    ).toEqual([5, null, 4])
  })
})

describe('新条件的校验与存档', () => {
  const create = (condition: AlertCondition, price?: number) =>
    applyAlertAction(
      { alerts: [], log: [] },
      { type: 'create', symbol: '600000.XSHG', condition, ...(price === undefined ? {} : { price }) },
      START,
      () => 'n',
    )

  it('涨跌幅可以是负数和 0，要大于 -100%；均价类不用给阈值', () => {
    expect(create('chgBelow', -3).result.ok).toBe(true)
    expect(create('chgAbove', 0).result.ok).toBe(true)
    expect(create('chgBelow', -100).result).toMatchObject({ ok: false, message: { id: 'alerts.rule.badChange' } })
    expect(create('chgBelow', Number.NaN).result.ok).toBe(false)
    expect(create('avgAbove').book.alerts[0]).toMatchObject({ price: 0, upper: null, window: null })
    expect(create('above').result.ok).toBe(false)
  })

  it('命中的读数随记录存下来，读回来一样', () => {
    const { book } = create('chgAbove', 3)
    const next = recordAlerts(book, [{ id: 'n', at: START, last: 10.31, reading: 3.1 }], [], () => 't')
    expect(next.log[0]).toMatchObject({ condition: 'chgAbove', price: 3, last: 10.31, reading: 3.1 })
    expect(decodeAlerts(JSON.parse(JSON.stringify(next)))).toEqual(next)
  })
})
