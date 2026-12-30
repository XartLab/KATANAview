// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  simulateStrategy,
  type AshareSettings,
  type StrategyBar,
  type StrategyIntentInput,
  type StrategySettings,
} from './strategy-sim.ts'

// 每根量 1000、开盘价就是给的数：市价单在下一根开盘一口吃完（B2 的开盘点分到 250，够 1 手）。
const bars = (opens: number[], closes = opens): StrategyBar[] =>
  opens.map((open, index) => ({
    time: index * 60_000,
    open,
    high: Math.max(open, closes[index]) + 1,
    low: Math.min(open, closes[index]) - 1,
    close: closes[index],
    volume: 1000,
  }))

const SETTINGS: StrategySettings = {
  initialCapital: 10_000,
  commissionPercent: 0,
  slippageTicks: 0,
  tickSize: '0.01',
  qtyStep: '0',
  qtyType: 'fixed',
  qtyValue: 1,
}

const entry = (bar: number, direction: 1 | -1, signal = 0, qty: number | null = null): StrategyIntentInput => ({
  bar,
  kind: 'entry',
  signal,
  direction,
  qty,
})

describe('脚本策略的成交（意图 → 回放撮合）', () => {
  it('S2：第 i 根的意图在第 i+1 根开盘成交，平仓后净盈亏 = (出 − 进) × 数量', () => {
    const result = simulateStrategy(
      bars([100, 101, 105, 110, 108]),
      [entry(0, 1), { bar: 2, kind: 'close', signal: 0 }],
      SETTINGS,
    )
    expect(result.trades).toHaveLength(1)
    const [trade] = result.trades
    expect(trade).toMatchObject({
      side: 'long',
      entryBar: 1,
      entryPrice: 101,
      exitBar: 3,
      exitPrice: 110,
      quantity: 1,
      pnl: 9,
      open: false,
    })
    expect(result.fills.map((fill) => [fill.bar, fill.side, fill.price])).toEqual([
      [1, 'buy', 101],
      [3, 'sell', 110],
    ])
    // 权益：第 1 根收盘 101 买进、收盘 101 → 10000；第 2 根收 105 → 10004；第 3 根卖在 110 → 10009。
    expect(result.equity).toEqual([10_000, 10_000, 10_004, 10_009, 10_009])
  })

  it('S1：同向再进忽略，反向进场先平再开', () => {
    const result = simulateStrategy(
      bars([100, 102, 104, 103, 99, 98]),
      [entry(0, 1), entry(1, 1), entry(2, -1, 1)],
      SETTINGS,
    )
    expect(
      result.trades.map((trade) => [trade.side, trade.entryPrice, trade.exitPrice, trade.pnl, trade.open]),
    ).toEqual([
      ['long', 102, 103, 1, false],
      // 空单 103 开、没平：按最后一根收盘 98 计 +5。
      ['short', 103, null, 5, true],
    ])
    expect(result.trades[0].exitSignal).toBeNull()
  })

  it('S5：手续费按成交额的百分比，滑点加在市价成交价上', () => {
    const result = simulateStrategy(bars([100, 100, 120, 120]), [entry(0, 1), { bar: 1, kind: 'closeAll' }], {
      ...SETTINGS,
      commissionPercent: 0.1,
      slippageTicks: 2,
    })
    const [trade] = result.trades
    // 买在 100 + 0.02，卖在 120 − 0.02；手续费 0.10002 + 0.11998。
    expect(trade.entryPrice).toBeCloseTo(100.02, 10)
    expect(trade.exitPrice).toBeCloseTo(119.98, 10)
    expect(trade.commission).toBeCloseTo(0.10002 + 0.11998, 10)
    expect(trade.pnl).toBeCloseTo(19.96 - 0.10002 - 0.11998, 10)
  })

  it('S4：权益百分比与金额按信号那根的收盘价折成数量，按步长向下取整；取整成 0 不下单', () => {
    const percent = simulateStrategy(bars([100, 100, 100]), [entry(0, 1)], {
      ...SETTINGS,
      qtyType: 'percent_of_equity',
      qtyValue: 50,
      qtyStep: '1',
    })
    expect(percent.trades[0].quantity).toBe(50)
    const cash = simulateStrategy(bars([100, 100, 100]), [entry(0, 1)], {
      ...SETTINGS,
      qtyType: 'cash',
      qtyValue: 250,
      qtyStep: '1',
    })
    expect(cash.trades[0].quantity).toBe(2)
    const zero = simulateStrategy(bars([100, 100]), [entry(0, 1)], {
      ...SETTINGS,
      qtyType: 'cash',
      qtyValue: 50,
      qtyStep: '1',
    })
    expect(zero.trades).toEqual([])
    expect(zero.skipped).toEqual([{ bar: 0, reason: 'zero-qty' }])
  })

  it('最后一根的意图不成交；平别的信号号不动仓位', () => {
    const result = simulateStrategy(
      bars([100, 101, 102]),
      [entry(0, 1, 3), { bar: 1, kind: 'close', signal: 1 }, entry(2, -1)],
      SETTINGS,
    )
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0]).toMatchObject({ signal: 3, open: true, entryPrice: 101 })
    expect(result.skipped).toEqual([{ bar: 2, reason: 'last-bar' }])
  })

  it('量不够时跨路径点成交（B2 的量平分给四个点），进场均价是加权的', () => {
    const thin: StrategyBar[] = [
      { time: 0, open: 100, high: 101, low: 99, close: 100, volume: 4 },
      // 开盘离低点近：路径 开 100 → 低 98 → 高 104 → 收 102，每点 1。
      { time: 60_000, open: 100, high: 104, low: 98, close: 102, volume: 4 },
      { time: 120_000, open: 102, high: 103, low: 101, close: 102, volume: 4 },
    ]
    const result = simulateStrategy(thin, [entry(0, 1, 0, 3)], SETTINGS)
    expect(result.fills.map((fill) => [fill.qty, fill.price])).toEqual([
      [1, 100],
      [1, 98],
      [1, 104],
    ])
    expect(result.trades[0].entryPrice).toBeCloseTo((100 + 98 + 104) / 3, 10)
  })

  it('已平的空单：开 100、平 90 赚 10（方向的符号）', () => {
    const result = simulateStrategy(bars([95, 100, 92, 90, 90]), [entry(0, -1), { bar: 2, kind: 'closeAll' }], SETTINGS)
    expect(result.trades).toMatchObject([{ side: 'short', entryPrice: 100, exitPrice: 90, pnl: 10, open: false }])
  })

  it('S3：反手时撤掉没成交完的进场委托，只平已成交的那部分', () => {
    const thin: StrategyBar[] = [
      { time: 0, open: 100, high: 101, low: 99, close: 100, volume: 4 },
      // 开盘离低点近：开 100 → 低 99 → 高 104 → 收 102，每点 0.5，4 手的进场这一根只成交 2 手。
      { time: 60_000, open: 100, high: 104, low: 99, close: 102, volume: 2 },
      { time: 120_000, open: 110, high: 111, low: 109, close: 110, volume: 1000 },
      { time: 180_000, open: 110, high: 111, low: 109, close: 110, volume: 1000 },
    ]
    const result = simulateStrategy(thin, [entry(0, 1, 0, 4), entry(1, -1, 1, 1)], SETTINGS)
    // 第 2 根：先平已成交的 2 手（卖 110），再开空 1 手；没成交的 2 手不再买。
    expect(result.fills.filter((fill) => fill.bar === 2).map((fill) => [fill.side, fill.qty, fill.role])).toEqual([
      ['sell', 2, 'exit'],
      ['sell', 1, 'entry'],
    ])
    expect(result.trades[0]).toMatchObject({ side: 'long', quantity: 2, open: false })
  })

  it('量一直是 0：委托不越积越多，成交不了的记成 unfilled', () => {
    const empty = bars(Array.from({ length: 400 }, () => 100)).map((bar) => ({ ...bar, volume: 0 }))
    const intents = Array.from({ length: 399 }, (_, at) => entry(at, at % 2 === 0 ? 1 : -1))
    const started = performance.now()
    const result = simulateStrategy(empty, intents, SETTINGS)
    expect(result.trades).toEqual([])
    expect(result.skipped.at(-1)).toEqual({ bar: 399, reason: 'unfilled' })
    // 每根最多一张在场的委托：400 根、399 次反手在毫秒级跑完（撤单前是平方增长，几秒）。
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

// A 股约束（S8–S12，#2170）。日线：每根一天，量够大；涨跌停价由测试直接给（调用方从 rules.ts 算好交进来）。
describe('A 股成交约束', () => {
  const DAY = 86_400_000
  const day = (opens: number[], closes = opens): StrategyBar[] =>
    opens.map((open, index) => ({
      time: index * DAY,
      open,
      high: Math.max(open, closes[index]),
      low: Math.min(open, closes[index]),
      close: closes[index],
      volume: 1_000_000,
    }))
  const FEES = { commissionRate: 0.00025, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 }
  const ashare = (count: number, patch: Partial<AshareSettings> = {}): AshareSettings => ({
    settlement: 'T+1',
    lot: { min: 100, step: 100 },
    limits: Array.from({ length: count }, () => null),
    days: Array.from({ length: count }, (_, at) => at),
    fees: { commissionRate: 0, commissionMin: 0, stampRate: 0, transferRate: 0 },
    ...patch,
  })
  const settings = (count: number, patch: Partial<AshareSettings> = {}): StrategySettings => ({
    ...SETTINGS,
    initialCapital: 1_000_000,
    qtyValue: 100,
    ashare: ashare(count, patch),
  })

  it.each([
    [2000, 11, 1000, 0, 2000, false],
    [2000, 10, 100, 190, 2290, false],
    [2000, 10, 100, 190, 2290, true],
    [3000, 10, 100, 200, 3300, false],
    [3000, 10, 1000, 200, 3400, false],
  ] as const)(
    '科创板资金 %i，开盘 %i，成交量 %i，成交 %i 股，权益 %i，同日续单 %s',
    (initialCapital, open, volume, qty, equity, sameDay) => {
      const series = day([10, open, open === 11 ? 12 : 11, 12])
      series[1] = { ...series[1], volume }
      if (sameDay) series[2] = { ...series[2], time: DAY + 60_000 }
      const result = simulateStrategy(series, [entry(0, 1, 0, 200), { bar: 2, kind: 'closeAll' }], {
        ...settings(4, { lot: { min: 200, step: 1 }, days: sameDay ? [0, 1, 1, 2] : [0, 1, 2, 3] }),
        initialCapital,
      })
      const bought = series.map((_, bar) =>
        result.fills.filter((f) => f.bar === bar && f.side === 'buy').reduce((sum, f) => sum + f.qty, 0),
      )
      expect(bought).toEqual([0, Math.min(qty, volume), Math.max(0, qty - volume), 0])
      expect(result.trades.reduce((sum, t) => sum + t.quantity, 0)).toBe(qty)
      expect(result.equity.at(-1)).toBe(equity)
    },
  )
  it('S9：开盘在涨停价上，进场买单撤掉，不拖到以后的日子', () => {
    const limits = [null, { up: 11, down: 9 }, { up: 12, down: 10 }, { up: 13, down: 11 }]
    const result = simulateStrategy(day([10, 11, 11.5, 11.8]), [entry(0, 1)], settings(4, { limits }))
    expect(result.trades).toEqual([])
    expect(result.fills).toEqual([])
    expect(result.skipped).toEqual([{ bar: 1, reason: 'limit-up' }])
  })

  it('S9：开盘低于涨停价（盘中才封）正常成交', () => {
    const limits = [null, { up: 11, down: 9 }, { up: 12, down: 10 }]
    const result = simulateStrategy(day([10, 10.5, 11], [10, 11, 11]), [entry(0, 1)], settings(3, { limits }))
    expect(result.trades).toMatchObject([{ entryBar: 1, entryPrice: 10.5, quantity: 100 }])
  })

  it('S10：开盘在跌停价上卖不掉，留到下一根；记进 blocks', () => {
    const limits = [null, { up: 11, down: 9 }, { up: 10, down: 8 }, { up: 9, down: 8 }, { up: 9.5, down: 7.5 }]
    // 第 0 根收盘进、第 1 根开盘买；第 2 根收盘出场意图 → 第 3 根开盘 8 ≤ 跌停 8 卖不掉；第 4 根开盘 8.5 卖出。
    const result = simulateStrategy(
      day([10, 10, 9, 8, 8.5, 8.5]),
      [entry(0, 1), { bar: 2, kind: 'closeAll' }],
      settings(6, { limits: [...limits, null] }),
    )
    expect(result.blocks).toEqual([{ bar: 3, reason: 'limit-down' }])
    expect(result.trades).toMatchObject([{ entryBar: 1, exitBar: 4, exitPrice: 8.5, open: false }])
  })

  it('S11：T+1，当天买入的当天不能卖，下一个交易日第一根卖出', () => {
    // 分钟线，两天各三根：第 0 根收盘进场意图、第 1 根（第一天）买入，第 1 根收盘出场意图 → 第 2 根同一天要卖，T+1 拦下，第 3 根（第二天）卖出。
    const minute: StrategyBar[] = [10, 10, 10.2, 10.4, 10.5, 10.6].map((open, index) => ({
      time: index * 60_000,
      open,
      high: open + 0.1,
      low: open - 0.1,
      close: open,
      volume: 1_000_000,
    }))
    const days = [0, 0, 0, 1, 1, 1]
    const intents = [entry(0, 1), { bar: 1, kind: 'closeAll' } as const]
    const on = simulateStrategy(minute, intents, settings(6, { days }))
    expect(on.trades).toMatchObject([{ entryBar: 1, exitBar: 3, exitPrice: 10.4 }])
    expect(on.blocks).toEqual([{ bar: 2, reason: 't1' }])
    // 关掉 A 股约束：下一根（同一天）就卖。
    const off = simulateStrategy(minute, intents, { ...settings(6, { days }), ashare: undefined })
    expect(off.trades).toMatchObject([{ entryBar: 1, exitBar: 2, exitPrice: 10.2 }])
    expect(off.blocks).toEqual([])
  })

  it('同一根 K 线的多次撮合共用 T+1 可卖数量', () => {
    const volumes = [400, 400, 400, 4000, 4000]
    const result = simulateStrategy(
      bars([10, 10, 10, 10, 10]).map((bar, index) => ({ ...bar, high: 10, low: 10, volume: volumes[index] })),
      [entry(0, 1, 0, 800), { bar: 2, kind: 'closeAll' }],
      settings(5, { days: [0, 0, 1, 1, 2] }),
    )
    expect(result.fills.filter((fill) => fill.side === 'sell').map((fill) => [fill.bar, fill.qty])).toEqual([
      [3, 400],
      [4, 400],
    ])
    expect(result.blocks).toEqual([{ bar: 3, reason: 't1' }])
  })

  it('顺延的平仓把成交、费用和盈亏记回原来的交易', () => {
    const result = simulateStrategy(
      bars([10, 10, 10, 11, 12, 13]).map((bar) => ({ ...bar, volume: 4000 })),
      [entry(0, 1), { bar: 1, kind: 'closeAll' }, entry(2, 1, 1)],
      settings(6, { days: [0, 0, 0, 0, 1, 2], fees: { ...FEES, stampRate: 0, transferRate: 0 } }),
    )
    expect(result.fills.map(({ bar, side, trade }) => [bar, side, trade])).toEqual([
      [1, 'buy', 0],
      [3, 'buy', 1],
      [4, 'sell', 0],
    ])
    expect(result.trades).toMatchObject([
      { id: 0, quantity: 100, exitBar: 4, commission: 10, pnl: 190, open: false },
      { id: 1, quantity: 100, exitBar: null, commission: 5, pnl: 195, open: true },
    ])
  })

  it('S11：T+0 的品种（转债、部分基金）当天能卖', () => {
    const minute: StrategyBar[] = [10, 10, 10.2, 10.4].map((open, index) => ({
      time: index * 60_000,
      open,
      high: open,
      low: open,
      close: open,
      volume: 1_000_000,
    }))
    const result = simulateStrategy(
      minute,
      [entry(0, 1), { bar: 1, kind: 'closeAll' }],
      settings(4, { settlement: 'T+0', days: [0, 0, 0, 0] }),
    )
    expect(result.trades).toMatchObject([{ exitBar: 2 }])
    expect(result.blocks).toEqual([])
  })

  it('S8：按 100 股取整（权益百分比折出 1234 股 → 1200），不到 100 股不下单；不做空', () => {
    const result = simulateStrategy(day([10, 10, 10]), [entry(0, 1)], {
      ...settings(3),
      initialCapital: 12_345,
      qtyType: 'percent_of_equity',
      qtyValue: 100,
    })
    expect(result.trades[0].quantity).toBe(1200)
    const small = simulateStrategy(day([10, 10]), [entry(0, 1)], {
      ...settings(2),
      initialCapital: 900,
      qtyType: 'cash',
      qtyValue: 900,
    })
    expect(small.trades).toEqual([])
    expect(small.skipped).toEqual([{ bar: 0, reason: 'zero-qty' }])
    const short = simulateStrategy(day([10, 10]), [entry(0, -1)], settings(2))
    expect(short.trades).toEqual([])
    expect(short.skipped).toEqual([{ bar: 0, reason: 'no-short' }])
  })

  it('S8：科创板 200 股起、1 股递增', () => {
    const result = simulateStrategy(day([10, 10, 10]), [entry(0, 1)], {
      ...settings(3, { lot: { min: 200, step: 1 } }),
      qtyType: 'cash',
      qtyValue: 2_555,
    })
    expect(result.trades[0].quantity).toBe(255)
  })

  it('S12：佣金每笔最低 5 元、过户费双向、印花税只卖出收；三项合计就是这笔的手续费', () => {
    // 买 1000 股 @10 = 10000 元：佣金 max(5, 2.5) = 5、过户 0.1；卖 1000 股 @12 = 12000 元：佣金 5、过户 0.12、印花税 6。
    const result = simulateStrategy(day([10, 10, 12, 12]), [entry(0, 1), { bar: 1, kind: 'closeAll' }], {
      ...settings(4, { fees: FEES }),
      qtyValue: 1000,
    })
    const [trade] = result.trades
    expect(trade.commission).toBeCloseTo(5 + 0.1 + 5 + 0.12 + 6, 10)
    expect(result.costs.commission).toBeCloseTo(10, 10)
    expect(result.costs.transfer).toBeCloseTo(0.22, 10)
    expect(result.costs.stamp).toBeCloseTo(6, 10)
    expect(trade.pnl).toBeCloseTo(2000 - 16.22, 10)
  })
})
