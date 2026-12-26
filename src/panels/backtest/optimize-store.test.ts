// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { cancelOptimize, costsOf, drift, followCharts, optimizeEntry as read, startOptimize } from './optimize-store'

const DAY = 86_400_000
const bars = Array.from({ length: 10 }, (_, at) => ({ time: at * DAY, open: 1, high: 1, low: 1, close: 1, volume: 1 }))
const request = { source: 's', slots: 0, inputs: [9, 21], bars, strategy: {}, tickSize: '1', qtyStep: '0' }
const run = {
  key: 'c:l',
  chartId: 'c',
  layerId: 'l',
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
      null,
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
      null,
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
      null,
    )
    cancelOptimize('b')
    await started
    late()
    expect(stopped).toBe(true)
    expect(read('b').job).toMatchObject({ state: 'cancelled', rows: [{ index: 0 }] })
  })

  it('开始那一刻拷一份行情，之后图上变了不受影响；无风险利率和切分照传；成本只改送出去的那份', async () => {
    const live = bars.map((bar) => ({ ...bar }))
    const own = { ...request, bars: live } as unknown as BacktestRequest
    const spy = vi.spyOn(research, 'optimize').mockResolvedValue({ ok: true, value: null })
    const started = startOptimize('e', { ...run, request: own }, axes, [[5, 21]], 3.5, {
      commission: 0.05,
      slippage: 2,
    })
    live.at(-1)!.close = 99
    live.push({ ...bars[0]!, time: 10 * DAY })
    await started
    const [sent, , stats] = spy.mock.calls[0]!
    expect(sent.bars).toEqual(bars)
    expect(sent.strategy).toMatchObject({ commission_percent: 0.05, slippage_ticks: 2 })
    expect(own.strategy).toEqual({})
    expect([sent.netRebalance, own.netRebalance]).toEqual([true, undefined])
    expect(stats).toMatchObject({ riskFreePercent: 3.5, split: 7 })
  })

  it('图上跟结果哪里不一样：多了 K 线是行情变了，改利率或成本是设置变了', async () => {
    vi.spyOn(research, 'optimize').mockResolvedValue({ ok: true, value: null })
    await startOptimize('f', run, axes, [[5, 21]], 2, null)
    const job = read('f').job!
    const now = { inputs: [], riskFree: 2, costs: null }
    expect(drift(job, run, now)).toEqual({ settings: false, bars: false })
    expect(drift(job, run, { ...now, riskFree: 3 }).settings).toBe(true)
    expect(drift(job, run, { ...now, costs: { commission: 0.05, slippage: 0 } }).settings).toBe(true)
    const longer = [...bars, { ...bars[0]!, time: 10 * DAY }]
    const grown = { ...run, request: { ...run.request!, bars: longer } }
    expect(drift(job, grown, now)).toEqual({ settings: false, bars: true })
  })

  it('换品种、改脚本、删图层、关图：停掉，存着的 K 线一起清；切到别的工作区、改参数不动', async () => {
    const aborted: string[] = []
    vi.spyOn(research, 'optimize').mockImplementation(async (sent, _combos, _stats, _on, signal) => {
      await new Promise<void>((resolve) =>
        signal!.addEventListener('abort', () => (aborted.push(sent.source), resolve())),
      )
      return { ok: false, reason: 'network', message: 'aborted' }
    })
    const layer = { id: 'l', ref: 'script', script: 'S', hidden: false }
    const board = (widgets: unknown[]) => ({
      workspace: {
        workspaces: [{ layout: { panes: [{ widgets: [{ id: 'other', config: { layers: [] } }] }, { widgets }] } }],
      },
    })
    const chart = (change: object = {}, layers: unknown[] = [layer]) => ({
      id: 'c',
      symbol: 'X',
      config: { layers },
      ...change,
    })
    let state = board([chart()])
    let notify = () => {}
    followCharts({
      get: () => state,
      subscribe: (listener: () => void) => {
        notify = listener
        return { unsubscribe: () => {} }
      },
    } as never)
    // 换到别的工作区：图在另一个工作区里，优化照跑，结果还在。
    const away = [chart({ id: 'elsewhere' })]
    const cases = [[chart({ symbol: 'Y' })], [chart({}, [{ ...layer, script: 'T' }])], [chart({}, [])], []]
    for (const [at, gone] of cases.entries()) {
      state = board([chart()])
      notify()
      const own = { ...run, request: { ...run.request!, source: `case ${at}` } }
      const started = startOptimize('c:l', own, axes, [[5, 21]], 2, null)
      state = board([chart({}, [{ ...layer, params: { fast: 5 }, hidden: true }])])
      notify()
      state = { workspace: { workspaces: [...board(away).workspace.workspaces, ...state.workspace.workspaces] } }
      notify()
      expect(read('c:l').job?.state).toBe('running')
      state = board(gone)
      notify()
      await started
      expect(aborted.at(-1)).toBe(`case ${at}`)
      expect(read('c:l').job).toBeNull()
    }
  })

  it('填过的成本只认当时的品种：换品种就不用，换回来还在', () => {
    const entry = { ...read('none'), costs: { symbol: 'X', commission: 0.05, slippage: null } }
    expect(costsOf(entry, 'X')).toMatchObject({ commission: 0.05, slippage: null })
    expect(costsOf(entry, 'Y')).toBeNull()
    expect(costsOf(read('none'), 'X')).toBeNull()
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
      null,
    )
    expect(read('d').job).toMatchObject({ state: { error: 'stream ended early' }, rows: [{ index: 0 }] })
  })
})
