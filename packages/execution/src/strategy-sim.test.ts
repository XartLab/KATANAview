// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { simulateStrategy, type StrategyBar, type StrategyIntentInput, type StrategySettings } from './strategy-sim.ts'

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
