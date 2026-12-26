// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { cancelOptimize, optimizeEntry as read, startOptimize } from './optimize-store'

const DAY = 86_400_000
const bars = Array.from({ length: 10 }, (_, at) => ({ time: at * DAY, open: 1, high: 1, low: 1, close: 1, volume: 1 }))
const request = { source: 's', slots: 0, inputs: [9, 21], bars, strategy: {}, tickSize: '1', qtyStep: '0' }
const run = {
  key: 'c:l',
  symbol: 'X',
  times: bars.map((bar) => bar.time),
  request: request as unknown as BacktestRequest,
} as unknown as StrategyRun
const axes = [{ index: 0, key: 'fast', values: [5, 9] }]
const segment = {
  profit: 1,
  returnRate: 0,
  maxDrawdown: 0,
  maxDrawdownRate: 0,
  sharpe: null,
  profitFactor: null,
  winRate: null,
  trades: 0,
}
const row = (index: number) => ({ index, ms: 1, whole: segment, inSample: segment, outSample: segment })

afterEach(() => vi.restoreAllMocks())

describe('参数优化的运行状态', () => {
  it('现在的参数在网格里就不多跑；不在就多跑一组，不算进试过的组数', async () => {
    const spy = vi.spyOn(research, 'optimize').mockImplementation(async (_request, combos, _stats, on) => {
      combos.forEach((_, index) => on.row(row(index)))
      return { ok: true, value: null }
    })
    await startOptimize(
      'a',
      run,
      axes,
      [
        [5, 21],
        [9, 21],
      ],
      2,
    )
    expect(read('a').job).toMatchObject({ total: 2, baseline: 1, state: 'done', split: 7 })
    expect(spy.mock.calls[0]![1]).toHaveLength(2)
    await startOptimize(
      'a',
      run,
      axes,
      [
        [5, 21],
        [6, 21],
      ],
      2,
    )
    expect(read('a').job).toMatchObject({
      total: 2,
      baseline: 2,
      combos: [
        [5, 21],
        [6, 21],
        [9, 21],
      ],
    })
    expect(read('a').tried.count).toBe(4)
  })

  it('取消：信号中止，已经跑完的留着，之后到的不收', async () => {
    let late = () => {}
    let stopped = false
    vi.spyOn(research, 'optimize').mockImplementation(async (_request, _combos, _stats, on, signal) => {
      on.row(row(0))
      await new Promise<void>((resolve) => signal!.addEventListener('abort', () => ((stopped = true), resolve())))
      late = () => on.row(row(1))
      return { ok: false, reason: 'network', message: 'aborted' }
    })
    const started = startOptimize(
      'b',
      run,
      axes,
      [
        [5, 21],
        [9, 21],
      ],
      2,
    )
    cancelOptimize('b')
    await started
    late()
    expect(stopped).toBe(true)
    expect(read('b').job).toMatchObject({ state: 'cancelled', rows: [{ index: 0 }] })
  })

  it('半路断了：写成出错，已经到的行还在', async () => {
    vi.spyOn(research, 'optimize').mockImplementation(async (_request, _combos, _stats, on) => {
      on.row(row(0))
      return { ok: false, reason: 'network', message: 'stream ended early' }
    })
    await startOptimize(
      'd',
      run,
      axes,
      [
        [5, 21],
        [9, 21],
      ],
      2,
    )
    expect(read('d').job).toMatchObject({ state: { error: 'stream ended early' }, rows: [{ index: 0 }] })
  })
})
