// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { PineStrategy } from '@katanaview/pine-wasm'
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { canPineProof, pineProofPlan, pineProofSignature, resetPineProofForTests, verifyPine } from './pine-proof-store'
import { closing, overlapOf } from './proof-model'

const HOUR = 3_600_000

const makeBars = (start: number, count: number, startPrice: number, step: number): Bar[] =>
  Array.from({ length: count }, (_, i) => {
    const close = startPrice + i * step
    return { time: start + i * HOUR, open: close - 1, high: close + 2, low: close - 2, close, volume: 10 }
  })

const makePineRun = (overrides: Partial<StrategyRun> = {}): StrategyRun => {
  const start = Date.UTC(2026, 9, 10, 0, 0)
  const bars = makeBars(start, 48, 1000, 1)
  const times = bars.map((b) => b.time)
  const closes = bars.map((b) => b.close)
  const equity = times.map((_, i) => 10_000 + i * 10)
  return {
    key: 'chart1:layer1',
    origin: 'pine',
    chartId: 'chart1',
    layerId: 'layer1',
    symbol: 'OKX:BTC-USDT-SWAP',
    title: 'J14均线交叉',
    initialCapital: 10_000,
    signals: ['L'],
    times,
    prices: { firstOpen: bars[0]!.open, closes },
    basis: { source: 'okx', adjust: 'none' },
    span: { slot: 'OKX:BTC-USDT-SWAP|H1', from: times[0]!, to: times.at(-1)!, days: 2, capped: false, chart: false },
    calendar: 'always',
    pineMarket: { bars, tickSize: 0.1 },
    pineScript: {
      source: 'strategy("t")',
      tick: 0.1,
      intervalMs: HOUR,
      inputs: { fast: 6, slow: 8 },
      schema: [],
    },
    status: {
      kind: 'done',
      result: {
        equity,
        trades: [
          {
            id: 0,
            side: 'long',
            signal: 0,
            exitSignal: 0,
            entryBar: 2,
            entryTime: times[2]!,
            exitBar: 10,
            exitTime: times[10]!,
            entryPrice: 1002,
            exitPrice: 1010,
            quantity: 1,
            commission: 0,
            pnl: 8,
            maxRunup: 10,
            maxDrawdown: -2,
            open: false,
          },
        ],
        fills: [],
        skipped: [],
      },
    },
    ...overrides,
  }
}

describe('pine-proof-store', () => {
  beforeEach(() => {
    resetPineProofForTests()
  })

  it('仅对已完成的 Pine 策略开放样本外再验，且参数变化会改变签名', () => {
    const run = makePineRun()
    expect(canPineProof(run)).toBe(true)
    expect(canPineProof({ ...run, origin: 'script' })).toBe(false)
    expect(canPineProof({ ...run, status: { kind: 'running' } })).toBe(false)
    const changed = makePineRun({
      pineScript: { ...run.pineScript!, inputs: { fast: 5, slow: 10 } },
    })
    expect(pineProofSignature(changed)).not.toBe(pineProofSignature(run))
  })

  it('计算出紧邻且不重叠的前一段历史，并拒绝与原区间重叠的再验请求', async () => {
    const run = makePineRun()
    const latest = run.times.at(-1)! + HOUR
    const plan = pineProofPlan(run, latest)
    expect(plan).not.toBeNull()
    expect(plan!.earlier).not.toBeNull()
    expect(overlapOf(closing(plan!.earlier!, 'H1'), plan!.used.spans)).toBeNull()

    let called = 0
    await verifyPine(
      run,
      { from: run.times[0]!, to: run.times[10]! },
      {
        loadBars: async () => {
          called++
          return []
        },
        runScript: async () => null,
      },
    )
    expect(called).toBe(0)
  })

  it('在不重叠前一段上重跑 Pine 策略并产出两段指标、曲线与已验次数', async () => {
    const run = makePineRun()
    const latest = run.times.at(-1)! + HOUR
    const plan = pineProofPlan(run, latest)!
    const oosBars = makeBars(plan.earlier!.from, 48, 950, -0.5)
    let seenBars = 0
    await verifyPine(run, plan.earlier!, {
      loadBars: async (_r, _s, _sig, onLoaded) => {
        onLoaded(oosBars.length)
        return oosBars
      },
      runScript: async (_script, bars) => {
        seenBars = bars.length
        const strategy: PineStrategy = {
          initial_capital: 10_000,
          closed: 1,
          open_profit: 0,
          equity: bars.map((_, i) => 10_000 - i * 5),
          trades: [
            {
              id: 0,
              entry_id: 'L',
              exit_id: 'Close entry(s) order L',
              entry_sequence: 1,
              entry_point: [1, 4],
              exit_point: [12, 4],
              long: true,
              entry_bar: 1,
              entry_time: bars[1]!.time,
              entry_price: 950,
              exit_bar: 12,
              exit_time: bars[12]!.time,
              exit_price: 944,
              quantity: 1,
              commission: 0,
              profit: -6,
              max_runup: 2,
              max_drawdown: 8,
            },
          ],
          rejected: [],
          pending: [],
          margin: { long: 100, short: 100, declared: false },
          ruin: null,
        }
        return strategy
      },
    })
    expect(seenBars).toBe(48)
    const afterPlan = pineProofPlan(run, latest)!
    expect(afterPlan.used.checked.length).toBe(1)
  })

  it('默认后面一段无行情数据时自动回退到不重叠的前面一段', async () => {
    const run = makePineRun()
    const latest = run.times.at(-1)! + 30 * 24 * HOUR
    const plan = pineProofPlan(run, latest)!
    expect(plan.later).not.toBeNull()
    expect(plan.earlier).not.toBeNull()
    const oosBars = makeBars(plan.earlier!.from, 48, 950, 0.5)
    const tried: number[] = []
    await verifyPine(
      run,
      plan.later!,
      {
        loadBars: async (_r, span, _sig, onLoaded) => {
          tried.push(span.from)
          if (span.from === plan.later!.from) return []
          onLoaded(oosBars.length)
          return oosBars
        },
        runScript: async (_script, bars) => ({
          initial_capital: 10_000,
          closed: 1,
          open_profit: 0,
          equity: bars.map((_, i) => 10_000 + i * 4),
          trades: [
            {
              id: 0,
              entry_id: 'L',
              exit_id: 'Close entry(s) order L',
              entry_sequence: 1,
              entry_point: [1, 4],
              exit_point: [12, 4],
              long: true,
              entry_bar: 1,
              entry_time: bars[1]!.time,
              entry_price: 950,
              exit_bar: 12,
              exit_time: bars[12]!.time,
              exit_price: 956,
              quantity: 1,
              commission: 0,
              profit: 6,
              max_runup: 8,
              max_drawdown: 1,
            },
          ],
          rejected: [],
          pending: [],
          margin: { long: 100, short: 100, declared: false },
          ruin: null,
        }),
      },
      plan.earlier!,
    )
    expect(tried).toEqual([plan.later!.from, plan.earlier!.from])
    const afterPlan = pineProofPlan(run, latest)!
    expect(afterPlan.used.checked.length).toBe(1)
  })
})
