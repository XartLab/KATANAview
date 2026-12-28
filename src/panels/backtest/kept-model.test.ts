// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { differences, keptRun } from './kept-model'
import { dropRun, keepRun, keptRuns, MAX_KEPT } from './kept-store'

const run = (change: Partial<StrategyRun> = {}) =>
  ({
    symbol: 'X',
    asked: 'a',
    times: [0, 60_000],
    initialCapital: 1000,
    span: { slot: 'X|M1', from: 0, to: 60_000, days: null, capped: false, chart: false },
    costs: { commission: 0.05, commissionFrom: 'venue', slippage: 0, slippageFrom: 'none', funding: 'wanted' },
    status: {
      kind: 'done',
      result: { trades: [], fills: [], equity: [1000, 1010], funding: { kind: 'ok', charges: [] } },
    },
    ...change,
  }) as unknown as StrategyRun
const kept = (change?: Partial<StrategyRun>) => keptRun(run(change), '均线', '快线 5')!

const box = new Map<string, string>()
beforeEach(() => {
  box.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => box.get(key) ?? null,
    setItem: (key: string, value: string) => box.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('存下来比', () => {
  it('正在重算、没跑完的存不了', () => {
    expect(keptRun(run({ updating: true }), '', '')).toBeNull()
    expect(keptRun(run({ status: { kind: 'running' } }), '', '')).toBeNull()
  })

  it('区间、成本不同要标出来；手续费谁定的不算不同，资金费没算成算不同', () => {
    const base = kept()
    expect(differences([base, kept({ asked: 'b' })])).toEqual([])
    expect(differences([base, kept({ times: [0, 120_000] })])).toEqual(['span'])
    const costs = run().costs!
    expect(differences([base, kept({ costs: { ...costs, commissionFrom: 'user' } })])).toEqual([])
    expect(differences([base, kept({ costs: { ...costs, slippage: 2 } })])).toEqual(['costs'])
    const short = { trades: [], fills: [], equity: [1000, 1010], funding: { kind: 'missing' } }
    expect(differences([base, kept({ status: { kind: 'done', result: short as never } })])).toEqual(['costs'])
    const exits = { stopLossPercent: 2, takeProfitPercent: null, maxHoldDays: null }
    expect(differences([base, kept({ exits, initialCapital: 2000 })])).toEqual(['capital', 'exits'])
  })

  it('固定佣金按张、按单或金额不同都提示成本差异，存取后仍能区分', () => {
    const fixed = (mode: 'cash_per_contract' | 'cash_per_order', amount: number) =>
      kept({ costs: { ...run().costs!, commission: null, fixed: { mode, amount } } })
    const contract = fixed('cash_per_contract', 1)
    const order = fixed('cash_per_order', 4)
    expect(differences([contract, order])).toEqual(['costs'])
    expect(differences([contract, fixed('cash_per_order', 1)])).toEqual(['costs'])
    expect(differences([order, fixed('cash_per_order', 1)])).toEqual(['costs'])
    expect(differences([contract, fixed('cash_per_contract', 2)])).toEqual(['costs'])
    expect(differences([order, fixed('cash_per_order', 4)])).toEqual([])
    keepRun(contract)
    keepRun(order)
    expect(differences(keptRuns())).toEqual(['costs'])
  })

  it('资金费这次没取到、下次取到了，读数一样也是两份；平均杠杆差得多要标出来', () => {
    const base = kept()
    const failed = kept({ costs: { ...run().costs!, funding: 'failed' } })
    expect(failed.figures).toEqual(base.figures)
    expect(failed.id).not.toBe(base.id)
    const levered = (qty: number) =>
      kept({
        prices: { firstOpen: 1, closes: [1, 1] },
        status: {
          kind: 'done',
          result: { trades: [], fills: [{ bar: 0, side: 'buy', qty }], equity: [1000, 1010], skipped: [] } as never,
        },
      })
    expect(levered(5000).figures.leverage!.peak).toBe(5)
    expect(differences([levered(1000), levered(5000)])).toContain('leverage')
    expect(differences([levered(1000), levered(1200)])).not.toContain('leverage')
  })

  it('同一份存两次还是一份，太多丢最早的，刷新后读得回来，写坏的当没有', () => {
    keepRun(kept())
    keepRun(kept())
    expect(keptRuns()).toHaveLength(1)
    for (let at = 0; at < MAX_KEPT; at++) keepRun(kept({ asked: `n${at}` }))
    expect(keptRuns()).toHaveLength(MAX_KEPT)
    expect(keptRuns()[0]!.id).toBe(kept({ asked: 'n0' }).id)
    dropRun(kept({ asked: 'n0' }).id)
    expect(keptRuns()).toHaveLength(MAX_KEPT - 1)
    localStorage.setItem('katana.backtest.kept', '[{"id":1},')
    expect(keptRuns()).toEqual([])
  })
})
