// SPDX-License-Identifier: AGPL-3.0-only
// 离场规则的金样例（#3039，strategy-sim.ts 的 X1–X5、S9–S13）：strategy-exits.vectors.json 由
// packages/execution/scripts/strategy_exits_reference.py（照口径另写的 Python 参考实现，口径出处写在它的文件头）跑出；
// 这里把同一份 K 线、涨跌停价、日序号交给 simulateStrategy，逐条对上进出场的根、价、原因、顺延与滑点成本。
// 重跑：在仓库根目录 `python3 packages/execution/scripts/strategy_exits_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import { simulateStrategy, type StrategyBar, type StrategyIntentInput } from './strategy-sim.ts'
import vectors from './strategy-exits.vectors.json'

const DAY = 86_400_000
const STOCK_FEES = { commissionRate: 0.00025, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 }

type Case = (typeof vectors.cases)[number] & {
  limits?: ({ up: number; down: number } | null)[]
  days?: number[]
  stopLoss?: number
  takeProfit?: number
  maxHold?: number
  close?: number
}

function simulate(item: Case) {
  const bars: StrategyBar[] = item.bars.map((bar, index) => ({ time: index * DAY, ...bar, volume: 10_000_000 }))
  const intents: StrategyIntentInput[] = [{ bar: item.entry, kind: 'entry', signal: 0, direction: 1, qty: 100 }]
  if (item.close !== undefined) intents.push({ bar: item.close, kind: 'closeAll' })
  const days = item.days ?? bars.map((_, index) => index)
  return simulateStrategy(bars, intents, {
    initialCapital: 1_000_000,
    commissionPercent: 0,
    slippageTicks: item.slippageTicks,
    tickSize: item.tick,
    qtyStep: '0',
    qtyType: 'fixed',
    qtyValue: 100,
    ashare: {
      settlement: item.settlement as 'T+0' | 'T+1',
      lot: { min: 100, step: 100 },
      limits: item.limits ?? bars.map(() => null),
      days,
      fees: item.kind === 'etf' ? { ...STOCK_FEES, stampRate: 0 } : STOCK_FEES,
    },
    exits: {
      stopLossPercent: item.stopLoss ?? null,
      takeProfitPercent: item.takeProfit ?? null,
      maxHoldDays: item.maxHold ?? null,
    },
  })
}

describe('离场规则的金样例（Python 参考实现跑出）', () => {
  it.each(vectors.cases as Case[])('$name', (item) => {
    const result = simulate(item)
    const expected = item.expected.trade
    expect(result.costs.slippage).toBeCloseTo(item.expected.slippage, 9)
    if (expected === null) {
      expect(result.trades).toEqual([])
      return
    }
    expect(result.trades).toHaveLength(1)
    const [trade] = result.trades
    expect(trade).toMatchObject({
      entryBar: expected.entryBar,
      exitBar: expected.exitBar,
      exitReason: expected.exitReason,
      exitDeferred: expected.exitDeferred,
      open: expected.open,
    })
    expect(trade.entryPrice).toBeCloseTo(expected.entryPrice, 9)
    if (expected.exitPrice === null) expect(trade.exitPrice).toBeNull()
    else expect(trade.exitPrice).toBeCloseTo(expected.exitPrice, 9)
    for (const key of ['exitTrigger', 'exitIntended'] as const) {
      const value = expected[key]
      if (value === null) expect(trade[key]).toBeNull()
      else expect(trade[key]).toBeCloseTo(value, 9)
    }
    if ('pnl' in expected && typeof expected.pnl === 'number') {
      expect(trade.pnl).toBeCloseTo(expected.pnl, 9)
      expect(trade.commission).toBeCloseTo(expected.commission as number, 9)
    }
  })

  it('印花税：ETF 不收、股票只收卖出', () => {
    const etf = vectors.cases.find((item) => item.kind === 'etf')! as Case
    const stock = vectors.cases.find((item) => item.name === '盘中止损按线价')! as Case
    expect(simulate(etf).costs.stamp).toBe(0)
    expect(simulate(stock).costs.stamp).toBeCloseTo(100 * 9.5 * 0.0005, 9)
  })
})

describe('成交时刻按 K 线记', () => {
  it('止损（盘中到线）与到期（收盘卖）的出场时刻都是那根 K 线自己的时刻，跟进场同一口径', () => {
    const stop = vectors.cases.find((item) => item.name === '盘中止损按线价')! as Case
    const hold = vectors.cases.find((item) => item.name === '到期按收盘价')! as Case
    for (const item of [stop, hold]) {
      const [trade] = simulate(item).trades
      expect(trade.entryTime).toBe(trade.entryBar * DAY)
      expect(trade.exitTime).toBe(trade.exitBar! * DAY)
    }
    for (const fill of simulate(stop).fills) expect(fill.time).toBe(fill.bar * DAY)
  })
})

describe('进场与保护单同一根里的先后（#3041 审阅）', () => {
  const MIN = 60_000
  const bar = (index: number, open: number, high: number, low: number, close: number, volume: number) => ({
    time: index * MIN,
    open,
    high,
    low,
    close,
    volume,
  })
  const plain = {
    initialCapital: 1_000_000,
    commissionPercent: 0,
    slippageTicks: 0,
    tickSize: '0.01',
    qtyStep: '0',
    qtyType: 'fixed' as const,
    qtyValue: 400,
    exits: { stopLossPercent: 1, takeProfitPercent: null, maxHoldDays: null },
  }

  it('进场那根：保护单只用进场之后的路径点与剩下的量，同一根累计成交不超过这根的量', () => {
    // 第 1 根量 400、开 10 高 12 低 10 收 12：进场 400 股吃满四个路径点（均价 11，止损线 10.89），
    // 这根没有剩下的路径点给止损；修前保护单把整根重撮一遍，开盘 10 就止损卖 400，这根累计 800。
    const bars = [bar(0, 10, 10, 10, 10, 1000), bar(1, 10, 12, 10, 12, 400), bar(2, 12, 12, 12, 12, 1000)]
    const result = simulateStrategy(bars, [{ bar: 0, kind: 'entry', signal: 0, direction: 1, qty: 400 }], plain)
    const onBar = result.fills.filter((fill) => fill.bar === 1)
    expect(onBar.reduce((sum, fill) => sum + fill.qty, 0)).toBeLessThanOrEqual(400)
    expect(onBar.filter((fill) => fill.side === 'sell')).toEqual([])
    expect(result.trades).toMatchObject([{ quantity: 400, open: true }])
  })

  it('进场只成交了一部分时止损：没成交的进场余单撤掉，不再买进已平掉的那笔', () => {
    // 第 1 根量 200：400 股只买进 200；第 2 根跳空开 9（低于止损线）量很足：止损卖掉 200，剩下 200 股的进场单不能再买。
    const bars = [
      bar(0, 10, 10, 10, 10, 1000),
      bar(1, 10, 10, 10, 10, 200),
      bar(2, 9, 9, 9, 9, 1_000_000),
      bar(3, 9, 9, 9, 9, 1_000_000),
    ]
    const result = simulateStrategy(bars, [{ bar: 0, kind: 'entry', signal: 0, direction: 1, qty: 400 }], plain)
    const net = result.fills.reduce((sum, fill) => sum + (fill.side === 'buy' ? fill.qty : -fill.qty), 0)
    expect(net).toBe(0)
    expect(result.fills.filter((fill) => fill.side === 'buy' && fill.bar >= 2)).toEqual([])
    expect(result.trades).toMatchObject([{ quantity: 200, open: false, exitReason: 'stop-loss', exitBar: 2 }])
  })
})
