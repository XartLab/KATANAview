// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { pineBreakEven } from '../../analysis/pine/break-even'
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

const pineRun = (symbol: string, change: Partial<StrategyRun> = {}) =>
  ({
    key: 'c:p',
    origin: 'pine',
    symbol,
    settingsKey: 'pine-1',
    initialCapital: 10_000,
    costs: { commission: 0.05, commissionFrom: 'venue', slippage: 0, slippageFrom: 'none', funding: 'engine' },
    pineScript: { source: 'strategy("t")', inputs: {}, tick: 0.1, intervalMs: 60_000, schema: [] },
    pineMarket: { bars: [{ time: 1, open: 100, high: 101, low: 99, close: 100, volume: 10 }], tickSize: 0.1 },
    status: { kind: 'done', result },
    ...change,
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

  it('A 股和缺请求的旧脚本没有拨杆；Pine 按比例收费时开启，固定佣金或变量成本关闭', () => {
    expect(canCost(run('BTC'))).toBe(true)
    expect(canCost(run('X', { ashare: {} as BacktestRequest['ashare'] }))).toBe(false)
    expect(canCost({ ...run('X'), request: undefined })).toBe(false)

    expect(canCost(pineRun('BTC-USDT-PERP.OKX'))).toBe(true)
    expect(
      canCost(
        pineRun('BTC-USDT-PERP.OKX', {
          costs: {
            commission: null,
            commissionFrom: 'user',
            fixed: { mode: 'cash_per_order', amount: 2 },
            slippage: 0,
            slippageFrom: 'none',
            funding: 'none',
          },
        }),
      ),
    ).toBe(false)
    expect(
      canCost(
        pineRun('BTC-USDT-PERP.OKX', {
          costs: { commission: null, commissionFrom: 'script', slippage: 0, slippageFrom: 'none', funding: 'none' },
        }),
      ),
    ).toBe(false)
    expect(canCost(pineRun('BTC-USDT-PERP.OKX', { pineScript: undefined }))).toBe(false)
  })

  it('Pine 走本地平衡点求解：换手续费不重算，换本金重算，中止时不写入', async () => {
    const value = { net: 12, funding: null, commission: 0.08, exact: true, fixed: true }
    const spy = vi.spyOn(pineBreakEven, 'find').mockResolvedValue(value)
    const btc = pineRun('BTC-USDT-PERP.OKX')
    await searchBreakEven(btc, new AbortController().signal)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(costEntry('c:p').breakEven).toEqual({ id: breakEvenId(btc), value })

    const dearer = pineRun('BTC-USDT-PERP.OKX', {
      costs: { commission: 0.1, commissionFrom: 'user', slippage: 1, slippageFrom: 'user', funding: 'engine' },
    })
    expect(breakEvenId(dearer)).toBe(breakEvenId(btc))
    expect(breakEvenId(pineRun('BTC-USDT-PERP.OKX', { initialCapital: 50_000 }))).not.toBe(breakEvenId(btc))

    const abort = new AbortController()
    abort.abort()
    spy.mockResolvedValueOnce(null)
    await searchBreakEven(pineRun('ETH-USDT-PERP.OKX'), abort.signal)
    expect(costEntry('c:p').breakEven).toEqual({ id: breakEvenId(btc), value })
  })
})
