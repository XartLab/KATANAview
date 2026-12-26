// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { costEntry, rerunCosts, updateCost } from './cost-store'

const request = {
  source: 's',
  bars: [],
  inputs: [],
  strategy: { commission_percent: 0, slippage_ticks: 0 },
  benchmark: { source: 'x', symbol: 'y', interval: 'D' },
} as unknown as BacktestRequest
const run = (key: string, symbol = 'X', configKey = '1') =>
  ({ key, symbol, configKey, request }) as unknown as StrategyRun
const result = (equity: number[]) => ({ equity, fills: [], trades: [], skipped: [] }) as BacktestResult

afterEach(() => vi.restoreAllMocks())

describe('成本拨杆的重跑', () => {
  it('没拨过照图上的成本跑，同向调仓按差额；松手后带新成本', async () => {
    const spy = vi.spyOn(research, 'backtest').mockResolvedValue({ ok: true, value: result([1]) })
    await rerunCosts(run('a'))
    expect(spy.mock.calls[0]![0]).toMatchObject({ netRebalance: true, strategy: { commission_percent: 0 } })
    expect(spy.mock.calls[0]![0]).not.toHaveProperty('benchmark')
    updateCost(run('a'), { settled: { commission: 0.05, slippage: 2 } })
    await rerunCosts(run('a'))
    expect(spy.mock.calls[1]![0].strategy).toMatchObject({ commission_percent: 0.05, slippage_ticks: 2 })
    expect(costEntry(run('a'))).toMatchObject({ state: 'idle', base: { costs: { commission: 0.05, slippage: 2 } } })
  })

  it('后一次断开前一次，前一次晚到也不盖掉新的', async () => {
    const replies: ((value: BacktestResult) => void)[] = []
    const signals: AbortSignal[] = []
    vi.spyOn(research, 'backtest').mockImplementation((_request, signal) => {
      signals.push(signal!)
      return new Promise((resolve) => replies.push((value) => resolve({ ok: true, value })))
    })
    const first = rerunCosts(run('b'))
    const second = rerunCosts(run('b'))
    expect(signals[0]!.aborted).toBe(true)
    replies[1]!(result([2]))
    await second
    replies[0]!(result([1]))
    await first
    expect(costEntry(run('b')).base?.result.equity).toEqual([2])
  })

  it('没跑成留着上一份，写原因；换品种、换参数从头来', async () => {
    const spy = vi.spyOn(research, 'backtest').mockResolvedValue({ ok: true, value: result([3]) })
    await rerunCosts(run('c'))
    spy.mockResolvedValue({ ok: false, reason: 'failed', message: '断了' })
    await rerunCosts(run('c'))
    expect(costEntry(run('c'))).toMatchObject({ state: { error: '断了' }, base: { result: { equity: [3] } } })
    expect(costEntry(run('c', 'Y')).base).toBeNull()
    expect(costEntry(run('c', 'X', '2')).base).toBeNull()
  })
})
