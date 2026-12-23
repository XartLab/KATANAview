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
