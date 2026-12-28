// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { breakEvenId, canCost, costEntry, searchBreakEven } from './cost-store'

const result = { equity: [0], fills: [], trades: [], skipped: [] } as BacktestResult
const request = {
  source: 's',
  bars: [],
  inputs: [],
  strategy: { commission_percent: 0, slippage_ticks: 0 },
  benchmark: { source: 'x', symbol: 'y', interval: 'D' },
  netRebalance: true,
} as unknown as BacktestRequest
const run = (symbol: string, change: Partial<BacktestRequest> = {}) =>
  ({
    key: 'c:l',
    symbol,
    settingsKey: '1',
    request: { ...request, ...change },
    status: { kind: 'done', result },
  }) as unknown as StrategyRun

afterEach(() => vi.restoreAllMocks())

describe('找平衡点', () => {
  it('跟图上同一份请求，不带基准；换了成本还是同一个平衡点，开关资金费不是', async () => {
    const value = { net: 1, funding: null, commission: 0.02, exact: true, fixed: true }
    const spy = vi.spyOn(research, 'breakEven').mockResolvedValue({ ok: true, value })
    const btc = run('BTC')
    await searchBreakEven(btc, new AbortController().signal)
    expect(spy.mock.calls[0]![0]).toMatchObject({ source: 's', netRebalance: true })
    expect(spy.mock.calls[0]![0]).not.toHaveProperty('benchmark')
    expect(costEntry('c:l').breakEven).toEqual({ id: breakEvenId(btc), value })
    const dearer = run('BTC', { strategy: { ...request.strategy, commission_percent: 0.05 } })
    expect(breakEvenId(dearer)).toBe(breakEvenId(btc))
    expect(breakEvenId(run('BTC', { funding: [[0, 0.01]] }))).not.toBe(breakEvenId(btc))
  })

  it('换了品种，旧请求晚到的回包不写', async () => {
    let late = () => {}
    const value = { net: 1, funding: null, commission: 0.02, exact: true, fixed: true }
    vi.spyOn(research, 'breakEven').mockImplementation(
      () => new Promise((resolve) => (late = () => resolve({ ok: true, value }))),
    )
    const before = costEntry('c:l').breakEven
    const abort = new AbortController()
    const search = searchBreakEven(run('ETH'), abort.signal)
    abort.abort()
    late()
    await search
    expect(costEntry('c:l').breakEven).toBe(before)
  })

  it('A 股和 Pine 没有拨杆', () => {
    expect(canCost(run('BTC'))).toBe(true)
    expect(canCost(run('X', { ashare: {} as BacktestRequest['ashare'] }))).toBe(false)
    expect(canCost({ ...run('X'), request: undefined })).toBe(false)
  })
})
