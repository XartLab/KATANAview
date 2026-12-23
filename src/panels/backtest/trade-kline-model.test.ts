// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import type { RunConstraints } from '../kit/order/strategy-runs'
import {
  ashareMarks,
  excursionFor,
  exitSignalIndex,
  signalLabel,
  showsClock,
  excursion,
  PAD_AFTER,
  PAD_BEFORE,
  sortTrades,
  tradeNav,
  tradeReturn,
  tradeShowRange,
  tradeTimeText,
  tradeSpan,
  tradeWindow,
} from './trade-kline-model'

/** 北京时间 2026-02-d 的 h:m（毫秒）。 */
const at = (d: number, h = 9, m = 30) => Date.UTC(2026, 1, d, h - 8, m)

type Ohlc = [open: number, high: number, low: number, close: number]
const bar = (time: number, [open, high, low, close]: Ohlc) => ({ time, open, high, low, close, volume: 100 })
/** 日线：2026-02-02 起每个工作日一根（2 月 2 日是周一）。 */
const daily = (rows: readonly Ohlc[]) => {
  const days: number[] = []
  for (let d = 2; days.length < rows.length; d += 1)
    if (new Date(Date.UTC(2026, 1, d)).getUTCDay() % 6 !== 0) days.push(d)
  return rows.map((row, index) => bar(at(days[index]!), row))
}
const flat = (count: number, price = 10): Ohlc[] => Array.from({ length: count }, () => [price, price, price, price])

const trade = (patch: Partial<BacktestTrade>): BacktestTrade => ({
  id: 0,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 0,
  entryPrice: 10,
  exitBar: null,
  exitTime: null,
  exitPrice: null,
  quantity: 100,
  commission: 0,
  pnl: 0,
  maxRunup: 0,
  maxDrawdown: 0,
  open: false,
  ...patch,
})
/** 在第 entry 根进、第 exit 根出（exit 省略是没平）。 */
const held = (
  bars: readonly { time: number }[],
  entry: number,
  exit: number | null,
  patch: Partial<BacktestTrade> = {},
) =>
  trade({
    entryBar: entry,
    entryTime: bars[entry]!.time,
    exitBar: exit,
    exitTime: exit === null ? null : bars[exit]!.time,
    exitPrice: exit === null ? null : 10,
    open: exit === null,
    ...patch,
  })

const applied = (patch: Partial<Extract<RunConstraints, { kind: 'applied' }>> = {}): RunConstraints => ({
  kind: 'applied',
  settlement: 'T+1',
  priceLimitPercent: 10,
  limitSchedule: [],
  lot: { min: 100, step: 100 },
  adjusted: false,
  ...patch,
})

describe('一笔交易在 K 线上的位置', () => {
  it('开盘进、几根后开盘出：持有根数是隔的根数，交易日数两头都算', () => {
    const bars = daily(flat(10))
    expect(tradeSpan(held(bars, 2, 5), bars, 'daily')).toEqual({ entry: 2, exit: 5, open: false, bars: 3, days: 4 })
  })

  it('同一根里进出：持有不足一根（0 根、1 个交易日）', () => {
    const bars = daily(flat(10))
    expect(tradeSpan(held(bars, 4, 4), bars, 'daily')).toMatchObject({ entry: 4, exit: 4, bars: 0, days: 1 })
  })

  it('没平：出场算到最后一根，最后一根也算一根持有', () => {
    const bars = daily(flat(10))
    expect(tradeSpan(held(bars, 7, null), bars, 'daily')).toEqual({ entry: 7, exit: 9, open: true, bars: 3, days: 3 })
  })

  it('分钟回测跨午休：按根数算，不按钟点；午休两边是同一个交易日', () => {
    const times = [at(3, 11, 27), at(3, 11, 28), at(3, 11, 29), at(3, 13, 0), at(3, 13, 1), at(3, 13, 2)]
    const bars = times.map((time) => bar(time, [10, 10, 10, 10]))
    expect(tradeSpan(held(bars, 1, 5), bars, 'intraday')).toMatchObject({ bars: 4, days: 1 })
  })

  it('分钟回测隔夜：跨两个交易日', () => {
    const times = [at(3, 14, 58), at(3, 14, 59), at(4, 9, 30), at(4, 9, 31)]
    const bars = times.map((time) => bar(time, [10, 10, 10, 10]))
    expect(tradeSpan(held(bars, 1, 3), bars, 'intraday')).toMatchObject({ bars: 2, days: 2 })
  })

  it('周线、月线回测：不写交易日数（一根是一周 / 一个月，按每根开盘日去重数出来的不是交易日；#3028 Codex P2）', () => {
    // 2026-02-02 周线进场、02-16 周线出场：原来写成「2 根 · 3 个交易日」。
    const bars = [at(2), at(9), at(16), at(23)].map((time) => bar(time, [10, 10, 10, 10]))
    expect(tradeSpan(held(bars, 0, 2), bars, 'coarse')).toEqual({ entry: 0, exit: 2, open: false, bars: 2, days: null })
    expect(tradeSpan(held(bars, 1, null), bars, 'coarse')).toMatchObject({ bars: 3, days: null })
  })

  it('K 线对不上这笔交易（重跑后变短、时刻不对）：null，不硬画', () => {
    const bars = daily(flat(5))
    expect(tradeSpan(held(daily(flat(10)), 7, 8), bars, 'daily')).toBeNull()
    // 进场时刻早于那一根的开盘：不是同一段 K 线。
    expect(tradeSpan(held(bars, 2, 3, { entryTime: bars[1]!.time }), bars, 'daily')).toBeNull()
  })
})

describe('可见区间', () => {
  it('持有区间前后各留 PAD_BEFORE / PAD_AFTER 根', () => {
    expect(tradeWindow({ entry: 100, exit: 110 }, 500)).toEqual({
      from: 100 - PAD_BEFORE,
      to: 110 + PAD_AFTER,
      clipped: { before: false, after: false },
    })
  })

  it('开在第一根：左边不留，标出没留够', () => {
    expect(tradeWindow({ entry: 0, exit: 3 }, 500)).toEqual({
      from: 0,
      to: 3 + PAD_AFTER,
      clipped: { before: true, after: false },
    })
  })

  it('平在最后一根（含没平的）：右边不留，标出没留够', () => {
    expect(tradeWindow({ entry: 480, exit: 499 }, 500)).toEqual({
      from: 480 - PAD_BEFORE,
      to: 499,
      clipped: { before: false, after: true },
    })
  })
})

describe('MFE / MAE', () => {
  it('多单：进场那根整根、中间每根的高低，出场那根只算出场价', () => {
    const bars = daily([
      [10, 10, 10, 10],
      [10, 10.5, 9.8, 10.2], // 进场：开盘 10 买，这根整根都在持仓里
      [10.2, 11, 10.1, 10.8], // 最高 11
      [10.8, 13, 9, 12], // 出场：开盘 10.8 卖，后面的 13 与 9 不算
    ])
    const span = tradeSpan(held(bars, 1, 3, { entryPrice: 10, exitPrice: 10.8 }), bars, 'daily')!
    const result = excursion({ side: 'long', entryPrice: 10, exitPrice: 10.8 }, span, bars)
    expect(result.mfe).toBeCloseTo(0.1)
    expect(result.mae).toBeCloseTo(-0.02)
    expect(result).toMatchObject({ mfePrice: 11, maePrice: 9.8, mfeBar: 2, maeBar: 1 })
  })

  it('空单：反过来，最低价是有利、最高价是不利', () => {
    const bars = daily([
      [10, 10.4, 9.5, 10],
      [10, 10, 10, 10],
    ])
    const span = tradeSpan(held(bars, 0, 1, { side: 'short', entryPrice: 10, exitPrice: 10 }), bars, 'daily')!
    const result = excursion({ side: 'short', entryPrice: 10, exitPrice: 10 }, span, bars)
    expect(result.mfe).toBeCloseTo(0.05)
    expect(result.mae).toBeCloseTo(-0.04)
  })

  it('持有不足一根：只看两个成交价，不拿整根的高低', () => {
    const bars = daily([[10, 20, 5, 10]])
    const span = tradeSpan(held(bars, 0, 0, { entryPrice: 10, exitPrice: 10.5 }), bars, 'daily')!
    expect(excursion({ side: 'long', entryPrice: 10, exitPrice: 10.5 }, span, bars)).toMatchObject({ mae: 0 })
    expect(excursion({ side: 'long', entryPrice: 10, exitPrice: 10.5 }, span, bars).mfe).toBeCloseTo(0.05)
  })

  it('没平：拿到最后一根整根', () => {
    const bars = daily([
      [10, 10, 10, 10],
      [10, 12, 9.5, 11],
    ])
    const span = tradeSpan(held(bars, 0, null), bars, 'daily')!
    const result = excursion({ side: 'long', entryPrice: 10, exitPrice: null }, span, bars)
    expect(result.mfe).toBeCloseTo(0.2)
    expect(result.mae).toBeCloseTo(-0.05)
  })

  it('收益率 = 净盈亏 ÷ 进场成本；成本是 0 时没有', () => {
    expect(tradeReturn({ pnl: 50, entryPrice: 10, quantity: 100 })).toBeCloseTo(0.05)
    expect(tradeReturn({ pnl: 50, entryPrice: 0, quantity: 100 })).toBeNull()
  })
})

describe('A 股标注', () => {
  it('没开 A 股约束：没有标注', () => {
    const bars = daily(flat(5))
    const span = tradeSpan(held(bars, 1, 3), bars, 'intraday')!
    expect(ashareMarks({ side: 'long' }, span, bars, { kind: 'off', reason: 'user' }, 0.01, [])).toBeNull()
  })

  it('T+1：分钟线上从进场那根到当天最后一根；日线上就是进场那一根', () => {
    const times = [at(3, 14, 57), at(3, 14, 58), at(3, 14, 59), at(4, 9, 30), at(4, 9, 31)]
    const minutes = times.map((time) => bar(time, [10, 10, 10, 10]))
    const span = tradeSpan(held(minutes, 1, 4), minutes, 'intraday')!
    expect(ashareMarks({ side: 'long' }, span, minutes, applied(), 0.01, [])?.t1).toEqual({ from: 1, to: 2 })
    const days = daily(flat(5))
    const daySpan = tradeSpan(held(days, 1, 3), days, 'daily')!
    expect(ashareMarks({ side: 'long' }, daySpan, days, applied(), 0.01, [])?.t1).toEqual({ from: 1, to: 1 })
    expect(ashareMarks({ side: 'long' }, daySpan, days, applied({ settlement: 'T+0' }), 0.01, [])?.t1).toBeNull()
  })

  it('涨停日买入、跌停日卖出：前收按上一天最后一根收盘、幅度按回测的分段，同服务撮合的口径', () => {
    // 10 → 11（+10% 涨停）→ 11.5 → 10.35（−10% 跌停）。
    const bars = daily([
      [10, 10, 10, 10],
      [10.5, 11, 10.5, 11],
      [11, 11.6, 11, 11.5],
      [11, 11, 10.35, 10.35],
    ])
    const span = tradeSpan(held(bars, 1, 3), bars, 'intraday')!
    expect(ashareMarks({ side: 'long' }, span, bars, applied(), 0.01, [])).toMatchObject({
      limitUpEntry: true,
      limitDownExit: true,
    })
    // 同样的价在 20% 的板（创业板）上不到涨跌停。
    expect(ashareMarks({ side: 'long' }, span, bars, applied({ priceLimitPercent: 20 }), 0.01, [])).toMatchObject({
      limitUpEntry: false,
      limitDownExit: false,
    })
    // 分段：从第 3 天起改成 20%，进场那天仍是 10% 的涨停，出场那天按 20% 不是跌停。
    const schedule = [
      { from: bars[0]!.time, percent: 10 },
      { from: bars[2]!.time, percent: 20 },
    ]
    expect(ashareMarks({ side: 'long' }, span, bars, applied({ limitSchedule: schedule }), 0.01, [])).toMatchObject({
      limitUpEntry: true,
      limitDownExit: false,
    })
  })

  it('分钟线：一天的收盘是当天最后一根；第一天没有前收，不判', () => {
    const bars = [at(3, 14, 59), at(4, 9, 30), at(4, 14, 59)].map((time, index) =>
      bar(time, index === 2 ? [11, 11, 11, 11] : [10, 10, 10, 10]),
    )
    const span = tradeSpan(held(bars, 1, 2), bars, 'daily')!
    expect(ashareMarks({ side: 'long' }, span, bars, applied(), 0.01, [])?.limitUpEntry).toBe(true)
    const first = tradeSpan(held(bars, 0, 1), bars, 'daily')!
    expect(ashareMarks({ side: 'long' }, first, bars, applied(), 0.01, [])?.limitUpEntry).toBe(false)
  })

  it('没有最小变动价位：不判涨跌停（不猜），T+1 照标', () => {
    const bars = daily([
      [10, 10, 10, 10],
      [11, 11, 11, 11],
      [11, 11, 11, 11],
    ])
    const span = tradeSpan(held(bars, 1, 2), bars, 'daily')!
    expect(ashareMarks({ side: 'long' }, span, bars, applied(), undefined, [])).toMatchObject({
      limitUpEntry: false,
      t1: { from: 1, to: 1 },
    })
  })

  it('持有期间被挡下的卖出：只留这笔区间里的', () => {
    const bars = daily(flat(8))
    const span = tradeSpan(held(bars, 2, 5), bars, 'daily')!
    const blocks = [
      { bar: 1, reason: 'limit-down' as const },
      { bar: 3, reason: 'limit-down' as const },
      { bar: 5, reason: 't1' as const },
      { bar: 6, reason: 't1' as const },
    ]
    expect(ashareMarks({ side: 'long' }, span, bars, applied(), 0.01, blocks)?.blocked).toEqual([
      { bar: 3, reason: 'limit-down' },
      { bar: 5, reason: 't1' },
    ])
  })
})

describe('交易列表的顺序与上一笔 / 下一笔', () => {
  const trades = [
    trade({ id: 0, entryTime: 3, exitTime: 5, pnl: 10 }),
    trade({ id: 1, entryTime: 1, exitTime: 2, pnl: -5 }),
    trade({ id: 2, entryTime: 2, exitTime: null, exitBar: null, open: true, pnl: 10 }),
  ]
  const ids = (list: readonly BacktestTrade[]) => list.map((item) => item.id)

  it('不排是回测原始顺序；按盈亏倒序时同值按序号', () => {
    expect(ids(sortTrades(trades, null))).toEqual([0, 1, 2])
    expect(ids(sortTrades(trades, { id: 'pnl', desc: true }))).toEqual([0, 2, 1])
    expect(ids(sortTrades(trades, { id: 'entry', desc: false }))).toEqual([1, 2, 0])
  })

  it('按出场排：没平的当作最晚', () => {
    expect(ids(sortTrades(trades, { id: 'exit', desc: false }))).toEqual([1, 0, 2])
  })

  it('上一笔 / 下一笔跟表格同序，到头是 null（不循环）', () => {
    const order = ids(sortTrades(trades, { id: 'pnl', desc: true }))
    expect(tradeNav(order, 2)).toEqual({ index: 1, total: 3, prev: 0, next: 1 })
    expect(tradeNav(order, 0)).toMatchObject({ prev: null, next: 2 })
    expect(tradeNav(order, 1)).toMatchObject({ prev: 2, next: null })
    expect(tradeNav(order, 9)).toEqual({ index: -1, total: 3, prev: null, next: null })
  })

  it('在图表里打开：进场那根到出场那根的开盘时刻', () => {
    const bars = daily(flat(6))
    expect(tradeShowRange({ entry: 1, exit: 4 }, bars)).toEqual({ from: bars[1]!.time, to: bars[4]!.time })
  })
})

describe('交易时刻与出场原因的写法', () => {
  it('日线只写北京时间的交易日，日内交给调用方写到分', () => {
    // 2026-02-03 00:00 UTC 是北京 08:00：日线写 2026-02-03，不写钟点。
    expect(tradeTimeText(Date.UTC(2026, 1, 3), false, () => 'x')).toBe('2026-02-03')
    // 北京时间 2026-02-03 00:30 是 UTC 前一天 16:30：按北京算是 02-03。
    expect(tradeTimeText(Date.UTC(2026, 1, 2, 16, 30), false, () => 'x')).toBe('2026-02-03')
    expect(tradeTimeText(Date.UTC(2026, 1, 3, 2), true, () => '2026-02-03 10:00')).toBe('2026-02-03 10:00')
  })

  it('出场：别的信号触发的写那个信号；平自己的、全部平仓、没平的不写', () => {
    expect(exitSignalIndex({ signal: 0, exitSignal: 1, open: false })).toBe(1)
    expect(exitSignalIndex({ signal: 0, exitSignal: 0, open: false })).toBeNull()
    expect(exitSignalIndex({ signal: 0, exitSignal: null, open: false })).toBeNull()
    expect(exitSignalIndex({ signal: 0, exitSignal: 1, open: true })).toBeNull()
  })

  it('信号名按来源分：内置示例给译文、用户起的名字原样、没名字写序号（#3028 评审）', () => {
    const limitUp = { id: '涨停', message: '涨停' }
    // 内置示例（脚本没改过）：有译文就用译文，不用脚本里的英文标识
    expect(signalLabel(0, ['Limit-up'], [limitUp])).toEqual({ kind: 'builtin', message: limitUp })
    // 用户脚本、Pine 策略：作者起的名字，原样
    expect(signalLabel(0, ['Limit-up'])).toEqual({ kind: 'named', name: 'Limit-up' })
    expect(signalLabel(1, ['Long', '突破'])).toEqual({ kind: 'named', name: '突破' })
    // 序号超出名单、名字是空的：写序号
    expect(signalLabel(2, ['Long'])).toEqual({ kind: 'numbered', index: 2 })
    expect(signalLabel(0, [''])).toEqual({ kind: 'numbered', index: 0 })
  })
})

describe('Pine 策略的偏移与没给周期时的时间（#2853 审阅）', () => {
  // 一根里涨到 12、跌到 8：按 K 线算 MFE +20%、MAE −20%；引擎（盘中撮合、收盘成交）说只经过了 +3 元 / −1 元（100 股 × 10 元的成本）。
  const bars = daily([
    [10, 12, 8, 10],
    [10, 10, 10, 10],
  ])
  const trade = held(bars, 0, 1, { entryPrice: 10, exitPrice: 10, quantity: 100, maxRunup: 30, maxDrawdown: -10 })
  const span = tradeSpan(trade, bars, 'daily')!

  it('Pine：用引擎给的 maxRunup / maxDrawdown 除以进场成本', () => {
    const result = excursionFor('pine', trade, span, bars)
    expect(result.mfe).toBeCloseTo(0.03)
    expect(result.mae).toBeCloseTo(-0.01)
  })

  it('脚本策略：照旧按 K 线算（开盘撮合，同 strategy-sim 的 S6）', () => {
    const result = excursionFor('script', trade, span, bars)
    expect(result.mfe).toBeCloseTo(0.2)
    expect(result.mae).toBeCloseTo(-0.2)
  })

  it('时间写不写钟点：只有日线、更粗的不写；日内与没给周期都写', () => {
    expect(showsClock('daily')).toBe(false)
    expect(showsClock('coarse')).toBe(false)
    expect(showsClock('intraday')).toBe(true)
    expect(showsClock(undefined)).toBe(true)
  })
})
