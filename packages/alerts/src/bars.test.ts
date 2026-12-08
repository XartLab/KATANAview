// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  alertHoldsAt,
  applyAlertAction,
  createBarState,
  decideBar,
  decodeAlerts,
  drawingAt,
  fillPlaceholders,
  recordAlerts,
  ruleHoldsAt,
  type AlertCondition,
  type AlertRepeat,
  type AlertRule,
  type AlertScript,
  type AlertSeries,
  type BarRow,
  type Columns,
  type PriceAlert,
} from './index.ts'

// 按周期判定的告警（bars.ts）：13 种条件（含正好等于、跳空穿越）、4 种触发（含收盘才确认）、画线、多条件、占位符、建与读回。

const MIN = 60_000
const T0 = Date.UTC(2026, 10, 15, 8)
/** 收盘价是这一串的 K 线（每根一分钟）。 */
const barsOf = (...closes: number[]): BarRow[] =>
  closes.map((close, k) => ({ time: T0 + k * MIN, open: close, high: close, low: close, close, volume: 1 }))
const prices: Columns = (series) => (series.kind === 'price' ? current.map((bar) => bar.close) : plotColumns(series))
let current: BarRow[] = []
let plotValues: Record<number, number[]> = {}
const plotColumns = (series: AlertSeries) => (series.kind === 'plot' ? plotValues[series.output]! : [])

const rule = (condition: AlertCondition, patch: Partial<AlertRule> = {}): AlertRule => ({
  condition,
  price: 100,
  upper: null,
  window: null,
  bars: null,
  ...patch,
})
/** 最后一根（正在走的）上成不成立。 */
const last = (r: AlertRule, ...closes: number[]) => {
  current = barsOf(...closes)
  return ruleHoldsAt(r, current, prices, current.length - 1)
}

const SCRIPT: AlertScript = { name: 'MA', wasm: 'AGFzbQ==', inputs: [], outputs: ['fast', 'slow', 'sig'], markers: [2] }
const plot = (output: number): AlertSeries => ({ kind: 'plot', script: SCRIPT, output })

describe('13 种条件', () => {
  it('穿越、上穿、下穿：比上一根与这一根；正好等于算穿过；跳空直接越过也算', () => {
    expect(last(rule('above'), 99, 100)).toBe(true) // 正好等于
    expect(last(rule('above'), 100, 101)).toBe(false) // 上一根已经在线上（等于）：不算再穿
    expect(last(rule('above'), 90, 130)).toBe(true) // 跳空
    expect(last(rule('above'), 101, 99)).toBe(false)
    expect(last(rule('below'), 101, 100)).toBe(true) // 正好等于
    expect(last(rule('below'), 130, 70)).toBe(true) // 跳空
    expect(last(rule('below'), 99, 101)).toBe(false)
    expect(last(rule('cross'), 99, 101)).toBe(true)
    expect(last(rule('cross'), 101, 99)).toBe(true)
    expect(last(rule('cross'), 101, 102)).toBe(false)
    // 只有一根：没有「上一根」，穿越类不成立。
    expect(last(rule('cross'), 101)).toBe(false)
  })

  it('大于、小于：严格比，正好等于不算', () => {
    expect(last(rule('greater'), 100)).toBe(false)
    expect(last(rule('greater'), 100.5)).toBe(true)
    expect(last(rule('less'), 100)).toBe(false)
    expect(last(rule('less'), 99.5)).toBe(true)
  })

  it('进入、离开、在通道内外：边界上算在通道内', () => {
    const channel = { price: 100, upper: 110 }
    expect(last(rule('enter', channel), 99, 100)).toBe(true) // 正好碰到下沿
    expect(last(rule('enter', channel), 120, 90)).toBe(false) // 跳空穿过整个通道：没进去
    expect(last(rule('enter', channel), 120, 110)).toBe(true)
    expect(last(rule('exit', channel), 110, 110.1)).toBe(true)
    expect(last(rule('exit', channel), 105, 106)).toBe(false)
    expect(last(rule('inside', channel), 110)).toBe(true)
    expect(last(rule('inside', channel), 110.1)).toBe(false)
    expect(last(rule('outside', channel), 99.9)).toBe(true)
    expect(last(rule('outside', channel), 100)).toBe(false)
  })

  it('在 n 根内上涨、下跌：比最近 n 根里的最低、最高；n 是往前看几根，正好够数算', () => {
    expect(last(rule('up', { price: 5, bars: 2 }), 100, 96, 99, 101)).toBe(true) // 101 - 96 = 5，96 在前 2 根里
    expect(last(rule('up', { price: 5, bars: 1 }), 100, 96, 99, 101)).toBe(false) // 只跟上一根 99 比
    expect(last(rule('down', { price: 5, bars: 3 }), 100, 105, 101, 100)).toBe(true)
    expect(last(rule('down', { price: 5.1, bars: 3 }), 100, 105, 101, 100)).toBe(false)
  })

  it('在 n 根内上涨百分比、下跌百分比', () => {
    expect(last(rule('upPct', { price: 10, bars: 2 }), 100, 100, 110)).toBe(true)
    expect(last(rule('upPct', { price: 10, bars: 2 }), 100, 100, 109.9)).toBe(false)
    expect(last(rule('downPct', { price: 10, bars: 1 }), 200, 180)).toBe(true)
    expect(last(rule('downPct', { price: 10, bars: 1 }), 200, 181)).toBe(false)
  })
})

describe('告警对象', () => {
  it('指标输出上穿另一条输出（快线上穿慢线）', () => {
    plotValues = { 0: [1, 2, 3], 1: [2, 2.5, 2.9] }
    current = barsOf(1, 1, 1)
    const crossUp = rule('above', { subject: plot(0), target: { kind: 'series', series: plot(1) } })
    expect(ruleHoldsAt(crossUp, current, prices, 2)).toBe(true)
    expect(ruleHoldsAt(crossUp, current, prices, 1)).toBe(false)
    // 缺值（NaN，预热期）不成立。
    plotValues = { 0: [Number.NaN, 3], 1: [2, 2.5] }
    current = barsOf(1, 1)
    expect(ruleHoldsAt(crossUp, current, prices, 1)).toBe(false)
  })

  it('指标输出跟负数比（MACD 之类）：不要求大于 0', () => {
    plotValues = { 0: [-3, -1] }
    current = barsOf(1, 1)
    expect(ruleHoldsAt(rule('above', { subject: plot(0), price: -2 }), current, prices, 1)).toBe(true)
  })

  it('序列标记：这一根有标记当 1，没有当 0', () => {
    plotValues = { 2: [Number.NaN, 105] }
    current = barsOf(1, 1)
    const appears = rule('greater', { subject: plot(2), price: 0 })
    expect(ruleHoldsAt(appears, current, prices, 1)).toBe(true)
    expect(ruleHoldsAt(appears, current, prices, 0)).toBe(false)
  })

  it('画线：水平线、趋势线按时间取值，平行通道两条边，矩形只在时间段里', () => {
    expect(drawingAt({ kind: 'hline', price: 5 }, T0)).toEqual({ lower: 5, upper: null })
    const trend = { kind: 'trend', a: { time: T0, price: 100 }, b: { time: T0 + 10 * MIN, price: 110 } } as const
    expect(drawingAt(trend, T0 + 5 * MIN)).toEqual({ lower: 105, upper: null })
    expect(drawingAt(trend, T0 + 20 * MIN)).toEqual({ lower: 120, upper: null }) // 两头延长
    expect(drawingAt({ ...trend, kind: 'channel', offset: -4 }, T0 + 5 * MIN)).toEqual({ lower: 101, upper: 105 })
    const rect = { kind: 'rect', from: T0, to: T0 + MIN, top: 110, bottom: 100 } as const
    expect(drawingAt(rect, T0 + MIN)).toEqual({ lower: 100, upper: 110 })
    expect(drawingAt(rect, T0 + 2 * MIN)).toBeNull()
  })

  it('价格上穿一条斜着的趋势线', () => {
    // 线在第 0 根 100、第 1 根 101、第 2 根 102；价 100.5 → 101.5 → 102：第 2 根正好碰到。
    const trend = { kind: 'trend', a: { time: T0, price: 100 }, b: { time: T0 + MIN, price: 101 } } as const
    const r = rule('above', { target: { kind: 'drawing', drawing: trend } })
    expect(last(r, 99, 100.5, 102)).toBe(true)
    expect(last(r, 99, 102, 103)).toBe(false)
  })

  it('多条件：全部满足（and）与任一满足（or）', () => {
    current = barsOf(100, 120)
    const base = { ...rule('greater', { price: 110 }) } as PriceAlert
    const also = (join: 'and' | 'or', price: number) =>
      ({ ...base, also: { join, rules: [rule('less', { price })] } }) as PriceAlert
    expect(alertHoldsAt(also('and', 130), current, prices, 1)).toBe(true)
    expect(alertHoldsAt(also('and', 115), current, prices, 1)).toBe(false)
    expect(alertHoldsAt({ ...also('or', 115), price: 200 }, current, prices, 1)).toBe(false)
    expect(alertHoldsAt({ ...also('or', 130), price: 200 }, current, prices, 1)).toBe(true)
  })
})

describe('四种触发', () => {
  /** 一串更新：每项是 [这次成不成立, 阶段, 时刻]，返回每次触发没有。 */
  const run = (repeat: AlertRepeat, steps: [boolean, 'live' | 'close', number][]) => {
    const state = createBarState()
    return steps.map(([holds, phase, at]) => decideBar(repeat, holds, phase, at, state))
  }

  it('只一次：第一次成立就触发（之后由告警簿把它停掉）', () => {
    expect(
      run('once', [
        [false, 'live', 0],
        [true, 'live', 1],
      ]),
    ).toEqual([false, true])
  })

  it('每次：每次由不成立变成成立；一直成立不重复', () => {
    expect(
      run('every', [
        [true, 'live', 0],
        [true, 'live', 1],
        [false, 'live', 2],
        [true, 'live', 3],
        [true, 'close', 4],
      ]),
    ).toEqual([true, false, false, true, false])
  })

  it('收盘一次：盘中穿过去又回来、收线时不成立，不触发；收线时成立才触发', () => {
    expect(
      run('close', [
        [true, 'live', 0],
        [false, 'live', 1],
        [false, 'close', 2],
        [true, 'live', 3],
        [true, 'close', 4],
      ]),
    ).toEqual([false, false, false, false, true])
  })

  it('每分钟一次：成立期间离上次触发满一分钟（正好一分钟算）', () => {
    expect(
      run('minute', [
        [true, 'live', 0],
        [true, 'live', MIN - 1],
        [true, 'live', MIN],
        [false, 'live', 2 * MIN + 5],
        [true, 'live', 2 * MIN + 6],
      ]),
    ).toEqual([true, false, true, false, true])
  })

  it('收盘才确认：价格的穿越，盘中穿过、收线收回，按「收盘一次」不触发', () => {
    const r = rule('above')
    current = barsOf(99, 101)
    const state = createBarState()
    const live = decideBar('close', ruleHoldsAt(r, current, prices, 1), 'live', 0, state)
    current = barsOf(99, 99.5) // 这一根收线时回到线下
    const closed = decideBar('close', ruleHoldsAt(r, current, prices, 1), 'close', 1, state)
    expect([live, closed]).toEqual([false, false])
  })
})

describe('占位符', () => {
  const bar: BarRow = { time: T0, open: 1, high: 3, low: 0.5, close: 2, volume: 42 }
  const context = {
    symbol: 'BTCUSDT-PERP.OKX',
    interval: 'M5',
    bar,
    now: T0 + 90_500,
    plots: [7.5, 8],
    names: ['fast', 'slow'],
  }
  it('照 TradingView 的写法替换；不认识的原样留着', () => {
    expect(
      fillPlaceholders(
        '{{ticker}} {{exchange}} {{interval}} {{open}}/{{high}}/{{low}}/{{close}} v{{volume}} {{time}} {{timenow}} {{plot_0}} {{plot("slow")}} {{plot_9}} {{nope}}',
        context,
      ),
    ).toBe('BTCUSDT-PERP OKX M5 1/3/0.5/2 v42 2026-11-15T08:00:00Z 2026-11-15T08:01:30Z 7.5 8 {{plot_9}} {{nope}}')
  })
})

describe('建、改、读回', () => {
  const create = (patch: Record<string, unknown>) =>
    applyAlertAction(
      { alerts: [], log: [] },
      { type: 'create', symbol: 'BTCUSDT-PERP.OKX', condition: 'above', price: 0, interval: 'M1', ...patch } as never,
      T0,
      () => 'a1',
    )

  it('指标上穿另一条输出，带周期、名字、消息、渠道；存档读回一样', () => {
    const outcome = create({
      subject: plot(0),
      target: { kind: 'series', series: plot(1) },
      repeat: 'close',
      name: '{{ticker}} 快线上穿',
      message: '{{ticker}} @ {{close}}',
      to: ['d00000001'],
    })
    expect(outcome.result).toMatchObject({ ok: true, id: 'a1' })
    const saved = outcome.book.alerts[0]!
    expect(saved).toMatchObject({ interval: 'M1', repeat: 'close', name: '{{ticker}} 快线上穿', to: ['d00000001'] })
    expect(decodeAlerts(JSON.parse(JSON.stringify(outcome.book)))).toEqual(outcome.book)
  })

  it('触发记录不带脚本模块，只留名字与输出名；读回来一样', () => {
    const outcome = create({ subject: plot(0), price: 1, repeat: 'every' })
    const next = recordAlerts(outcome.book, [{ id: 'a1', at: T0, last: 2 }], [], () => 't1')
    expect(next.log[0]!.subject).toMatchObject({
      kind: 'plot',
      script: { name: 'MA', wasm: '', outputs: SCRIPT.outputs },
    })
    expect(decodeAlerts(JSON.parse(JSON.stringify(next))).log).toEqual(next.log)
  })

  it('挡下配不上的：没有周期就没有「收盘一次」，n 根越界，通道类配单线，脚本没有这个输出', () => {
    const plain = applyAlertAction(
      { alerts: [], log: [] },
      { type: 'create', symbol: 'X.SIM', condition: 'above', price: 1, repeat: 'close' },
      T0,
      () => 'a',
    )
    expect(plain.result.ok).toBe(false)
    expect(create({ condition: 'up', price: 1, bars: 0 }).result.ok).toBe(false)
    expect(create({ condition: 'up', price: 1, bars: 3 }).result.ok).toBe(true)
    expect(
      create({ condition: 'enter', target: { kind: 'drawing', drawing: { kind: 'hline', price: 1 } } }).result.ok,
    ).toBe(false)
    expect(create({ subject: plot(5) }).result.ok).toBe(false)
    expect(create({ interval: 'M2' }).result.ok).toBe(false)
  })

  it('自选告警：一批里几个品种一起触发各记一条，记录写的是触发的品种与替换好的消息', () => {
    const outcome = create({ symbol: '我的自选', symbols: ['A.SIM', 'B.SIM'], condition: 'greater', price: 1 })
    const next = recordAlerts(
      outcome.book,
      [
        { id: 'a1', at: T0, last: 2, symbol: 'A.SIM', message: 'A!' },
        { id: 'a1', at: T0, last: 3, symbol: 'B.SIM', message: 'B!' },
      ],
      [],
      (() => {
        let k = 0
        return () => `t${++k}`
      })(),
    )
    expect(next.log.map((item) => [item.symbol, item.message])).toEqual([
      ['B.SIM', 'B!'],
      ['A.SIM', 'A!'],
    ])
    expect(next.alerts[0]!.status).toBe('triggered')
  })
})
