// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar, type PineEngine, type PineStrategy } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { findPineBreakEvenCore, pineBreakEven } from './break-even'
import { runPine } from './client'
import { withPineCosts } from './costs'

vi.mock('./client', () => ({ runPine: vi.fn() }))

const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)

const synthetic = (
  initialCapital: number,
  net: number,
  trades: { quantity: number; entryPrice: number; exitPrice: number | null }[],
): PineStrategy => ({
  initial_capital: initialCapital,
  trades: trades.map((trade, index) => ({
    id: index,
    entry_id: 'L',
    entry_sequence: index,
    entry_point: [0, 0],
    exit_point: trade.exitPrice === null ? null : [1, 0],
    exit_id: trade.exitPrice === null ? null : 'Close entry(s) order L',
    long: true,
    quantity: trade.quantity,
    entry_bar: 0,
    entry_time: START,
    entry_price: trade.entryPrice,
    exit_bar: trade.exitPrice === null ? null : 1,
    exit_time: trade.exitPrice === null ? null : START + DAY,
    exit_price: trade.exitPrice,
    commission: 0,
    profit: net,
    max_runup: 0,
    max_drawdown: 0,
  })),
  closed: trades.filter((trade) => trade.exitPrice !== null).length,
  equity: [initialCapital, initialCapital + net],
  open_profit: 0,
  margin: { long: 100, short: 100, declared: false },
  ruin: null,
  rejected: [],
})

describe('Pine 回本费率算法（findPineBreakEvenCore）', () => {
  it('固定手数一步命中：exact=true、fixed=true，等于毛利除以成交额', async () => {
    let calls = 0
    const found = await findPineBreakEvenCore((rate) => {
      calls++
      // 1 份 100 买、102 卖，成交额 202，零成本净赚 2。
      const fee = (202 * rate) / 100
      return synthetic(1000, 2 - fee, [{ quantity: 1, entryPrice: 100, exitPrice: 102 }])
    })
    expect(calls).toBe(2)
    expect(found).toEqual({
      net: 2,
      funding: null,
      commission: (2 / 202) * 100,
      exact: true,
      fixed: true,
    })
  })

  it('不收成本也不赚或无成交：commission 为 null', async () => {
    const losing = await findPineBreakEvenCore(() =>
      synthetic(1000, -5, [{ quantity: 1, entryPrice: 100, exitPrice: 95 }]),
    )
    expect(losing).toEqual({ net: -5, funding: null, commission: null, exact: true, fixed: true })
    const empty = await findPineBreakEvenCore(() => synthetic(1000, 0, []))
    expect(empty).toEqual({ net: 0, funding: null, commission: null, exact: true, fixed: true })
  })

  it('大本金小仓位：盈利远小于本金仍精确找到回本费率', async () => {
    const found = await findPineBreakEvenCore((rate) => {
      const fee = (200.05 * rate) / 100
      return synthetic(1_000_000, 0.05 - fee, [{ quantity: 1, entryPrice: 100, exitPrice: 100.05 }])
    })
    expect(found).toMatchObject({ exact: true, fixed: true })
    expect(found!.net).toBeCloseTo(0.05, 8)
    expect(found!.commission! * 100).toBeCloseTo(2.4994, 3)
  })

  it('阶跃跳过零点：exact=false，给出未亏那一侧的上限', async () => {
    const found = await findPineBreakEvenCore((rate) => {
      const net = rate <= 0.5 ? 10 - rate * 10 : -20
      return synthetic(1000, net, [{ quantity: 1, entryPrice: 100, exitPrice: 110 }])
    })
    expect(found).toMatchObject({ exact: false, fixed: false })
    expect(found!.commission!).toBeCloseTo(0.5, 4)
  })

  it('收到中止信号或引擎失败时返回 null', async () => {
    const abort = new AbortController()
    let calls = 0
    const aborted = await findPineBreakEvenCore(() => {
      calls++
      abort.abort()
      return synthetic(1000, 10, [{ quantity: 1, entryPrice: 100, exitPrice: 110 }])
    }, abort.signal)
    expect(aborted).toBeNull()
    expect(calls).toBe(1)

    const failed = await findPineBreakEvenCore(() => null)
    expect(failed).toBeNull()
  })
})

describe('Pine WASM 真引擎回本费率端到端验证', () => {
  let pine: PineEngine

  beforeAll(async () => {
    const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))
    pine = await loadPine(wasm)
  })

  it('按权益定仓的非线性策略：弦截收敛到重跑净盈亏为零，高于零成本毛利/成交额', async () => {
    const prices: [number, number][] = [
      [100, 100],
      [100, 100],
      [100, 100],
      [100, 100],
      [200, 100],
      [100, 100],
      [50.5, 50.5],
      [50.5, 50.5],
    ]
    const bars: PineBar[] = prices.map(([open, close], index) => [
      START + index * DAY,
      open,
      Math.max(open, close),
      Math.min(open, close),
      close,
      1e9,
    ])
    const baseSource = `//@version=6
strategy("Equity Sizing", overlay = true, initial_capital = 1000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100, commission_type = strategy.commission.percent, commission_value = 0.1, slippage = 2)
if bar_index == 0
    strategy.entry("L1", strategy.long)
if bar_index == 3
    strategy.close("L1")
if bar_index == 4
    strategy.entry("L2", strategy.long)
if bar_index == 5
    strategy.close("L2")
`
    const runAt = (commission: number) => {
      const source = withPineCosts(baseSource, { commission, slippage: 0 })
      const res = pine.run({ source, bars, intervalMs: DAY, ticker: '', tick: 0.01, logs: false })
      return res.ok ? (res.strategy ?? null) : null
    }
    const found = await findPineBreakEvenCore(runAt)
    expect(found).not.toBeNull()
    expect(found!.exact).toBe(true)
    expect(found!.fixed).toBe(false)
    expect(found!.net).toBeCloseTo(10, 6)
    expect(found!.commission! * 100).toBeGreaterThan(20)
    const verify = runAt(found!.commission!)!
    expect(verify.equity.at(-1)! - verify.initial_capital).toBeCloseTo(0, 3)
  })
})

describe('pineBreakEven.find', () => {
  it('每次重跑交给 Worker 的是一块还没被交出去的行情缓冲区', async () => {
    let runs = 0
    vi.mocked(runPine).mockImplementation(async (request) => {
      // 跟真的 runPine 一样把缓冲区转交出去；同一块交第二次会抛 DataCloneError。
      structuredClone(request.bars, { transfer: [request.bars.buffer] })
      const net = runs++ === 0 ? 100 : 0
      return {
        ok: true,
        result: { ok: true, strategy: synthetic(10_000, net, [{ quantity: 1, entryPrice: 100, exitPrice: 200 }]) },
      } as never
    })
    const bars = [{ time: START, open: 1, high: 1, low: 1, close: 1, volume: 1 }]
    const found = await pineBreakEven.find({ source: 'strategy("x")', intervalMs: DAY } as never, bars)
    expect(runs).toBeGreaterThan(1)
    expect(found).not.toBeNull()
  })
})
