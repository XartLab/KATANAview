// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import * as pineOptimize from '../../analysis/pine/optimize'
import { research, type BacktestRequest } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import {
  basisOf,
  cancelOptimize,
  drift,
  followCharts,
  optimizeEntry as read,
  startOptimize,
  wholeRequest,
} from './optimize-store'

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
  it('一年的期数按品种的交易日历：样本外落在周末、跨到下一年，样本内的都不变', () => {
    const of = (calendar: StrategyRun['calendar'], shift: number) =>
      basisOf(
        { calendar, cadence: 'intraday' },
        { bars: bars.map((bar, at) => ({ ...bar, time: Date.UTC(2025, 11, 22) + at * DAY + (at >= 7 ? shift : 0) })) },
        3,
      ).perYear
    expect(of('always', 0)).toEqual({ inSample: 365, whole: 365 })
    expect(of('weekdays', 2 * DAY)).toEqual({ inSample: 252, whole: 252 })
    expect(of('cn', 0).inSample).toBe(243)
    expect(of('cn', 30 * DAY).inSample).toBe(243)
    expect(of('cn', 30 * DAY).whole).not.toBe(243)
  })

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

  it('开始那一刻拷一份行情，之后图上变了不受影响；无风险利率和切分照传；成本就是图上那份的', async () => {
    const live = bars.map((bar) => ({ ...bar }))
    const own = { ...request, bars: live, netRebalance: true, funding: [[0, 0.01]] } as unknown as BacktestRequest
    const spy = vi.spyOn(research, 'optimize').mockResolvedValue({ ok: true, value: null })
    const started = startOptimize('e', { ...run, request: own }, axes, [[5, 21]], 3.5)
    live.at(-1)!.close = 99
    live.push({ ...bars[0]!, time: 10 * DAY })
    await started
    const [sent, , stats] = spy.mock.calls[0]!
    expect(sent.bars).toEqual(bars)
    expect({ ...sent, bars: null }).toEqual({ ...own, bars: null })
    expect(stats).toMatchObject({ riskFreePercent: 3.5, split: 7 })
  })

  it('有一组资金费历史不够：整批去掉资金费重跑，不留一半扣一半没扣的', async () => {
    const own = { ...run, request: { ...run.request!, source: 'mix', funding: [[0, 0.01]] as const } }
    const spy = vi.spyOn(research, 'optimize').mockImplementation(async (sent, combos, _stats, on) => {
      combos.forEach((_, index) =>
        on.row(sent.funding && index === 1 ? { ...row(index), fundingShort: 'inSample' as const } : row(index)),
      )
      return { ok: true, value: null }
    })
    await startOptimize(
      'g',
      own,
      axes,
      [
        [5, 21],
        [9, 21],
      ],
      2,
    )
    expect(spy.mock.calls.map(([sent]) => 'funding' in sent)).toEqual([true, false])
    const { job, tried } = read('g')
    expect(job).toMatchObject({
      state: 'done',
      dropped: { funding: [[0, 0.01]], from: 'start' },
      rows: [{ index: 0 }, { index: 1 }],
    })
    expect(job!.request).not.toHaveProperty('funding')
    expect(tried.count).toBe(2)
    expect(drift(job!, own, { inputs: [], riskFree: 2 }).settings).toBe(false)
  })

  it('只有样本外缺资金费历史：样本内照算、排名不动，样本外和整段整批去掉重跑', async () => {
    const own = { ...run, request: { ...run.request!, source: 'tail', funding: [[0, 0.01]] as const } }
    const spy = vi.spyOn(research, 'optimize').mockImplementation(async (_sent, _combos, stats, on) => {
      on.row(stats.wholeFunding ? { ...row(0), fundingShort: 'whole' } : row(0))
      return { ok: true, value: null }
    })
    await startOptimize('h', own, axes, [[5, 21]], 2)
    expect(spy.mock.calls.map(([sent, , stats]) => ['funding' in sent, stats.wholeFunding])).toEqual([
      [true, true],
      [true, false],
    ])
    const job = read('h').job!
    expect(job).toMatchObject({ state: 'done', dropped: { from: 'split' }, rows: [{ index: 0 }] })
    expect(job.request?.funding).toEqual([[0, 0.01]])
    expect(wholeRequest(job)).not.toHaveProperty('funding')
    expect(drift(job, own, { inputs: [], riskFree: 2 }).settings).toBe(false)
  })

  it('图上跟结果哪里不一样：多了 K 线是行情变了，改利率或成本是设置变了', async () => {
    vi.spyOn(research, 'optimize').mockResolvedValue({ ok: true, value: null })
    await startOptimize('f', run, axes, [[5, 21]], 2)
    const job = read('f').job!
    const now = { inputs: [], riskFree: 2 }
    expect(drift(job, run, now)).toEqual({ settings: false, bars: false })
    expect(drift(job, run, { ...now, riskFree: 3 }).settings).toBe(true)
    const other = (change: object) => ({ ...run, request: { ...run.request!, ...change } })
    expect(drift(job, other({ strategy: { commission_percent: 0.05 } }), now).settings).toBe(true)
    expect(drift(job, other({ funding: [[0, 0.01]] }), now).settings).toBe(true)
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
      const started = startOptimize('c:l', own, axes, [[5, 21]], 2)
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

describe('Pine 参数优化的运行状态', () => {
  const schema = [
    {
      id: 'in_0',
      kind: 'int' as const,
      control: 'standard' as const,
      default: 9,
      title: 'Fast length',
      tooltip: null,
      group: null,
      min: 1,
      max: 500,
      step: 1,
      options: null,
      option_titles: null,
    },
    {
      id: 'in_1',
      kind: 'int' as const,
      control: 'standard' as const,
      default: 21,
      title: 'Slow length',
      tooltip: null,
      group: null,
      min: 1,
      max: 500,
      step: 1,
      options: null,
      option_titles: null,
    },
  ]
  const rawSource = '//@version=6\nstrategy("Demo")\n'
  const pineRun = {
    key: 'c:p',
    origin: 'pine' as const,
    chartId: 'c',
    layerId: 'p',
    symbol: 'BTCUSDT.BINANCE',
    calendar: 'always' as const,
    cadence: 'daily' as const,
    times: bars.map((bar) => bar.time),
    pineMarket: { bars, tickSize: 0.01 },
    pineScript: { source: rawSource, rawSource, inputs: {}, tick: 0.01, intervalMs: DAY, schema },
  } as unknown as StrategyRun

  it('Pine 策略走 optimizePine 批量计算，记录基线、试过组数与行情快照，成本改写触发设置漂移', async () => {
    const spy = vi.spyOn(pineOptimize, 'optimizePine').mockImplementation(async (_req, combos, _stats, on) => {
      on.start?.({ total: combos.length, threads: 2, limit: 4 })
      combos.forEach((_, index) => on.row(row(index)))
      return { ok: true }
    })
    await startOptimize(
      'pine-a',
      pineRun,
      [{ index: 0, key: 'in_0', values: [5, 6] }],
      [
        [5, 21],
        [6, 21],
      ],
      2,
    )
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![1]).toEqual([{ in_0: 5 }, { in_0: 6 }, {}])
    const job = read('pine-a').job!
    expect(job).toMatchObject({ total: 2, baseline: 2, state: 'done', split: 7, threads: 2 })
    expect(read('pine-a').tried.count).toBe(2)

    const now = { inputs: [{ index: 0 }, { index: 1 }], riskFree: 2 }
    expect(drift(job, pineRun, now)).toEqual({ settings: false, bars: false })
    // 改了手续费注入后的源码：settings 漂移，但 rawSource 不变，所以 triedKey 不重置
    const charged = {
      ...pineRun,
      pineScript: { ...pineRun.pineScript!, source: '//@version=6\nstrategy("Demo", commission_value = 0.1)\n' },
    }
    expect(drift(job, charged, now)).toEqual({ settings: true, bars: false })
    // 行情增加一根：bars 漂移
    const grown = { ...pineRun, pineMarket: { bars: [...bars, { ...bars[0]!, time: 10 * DAY }], tickSize: 0.01 } }
    expect(drift(job, grown, now)).toEqual({ settings: false, bars: true })
  })

  it('Pine 优化支持中途取消并保留已完成的组', async () => {
    let stopped = false
    vi.spyOn(pineOptimize, 'optimizePine').mockImplementation(async (_req, _combos, _stats, on, signal) => {
      on.row(row(0))
      await new Promise<void>((resolve) => signal!.addEventListener('abort', () => ((stopped = true), resolve())))
      return { ok: false, message: 'aborted' }
    })
    const pending = startOptimize(
      'pine-cancel',
      pineRun,
      [{ index: 0, key: 'in_0', values: [5, 9] }],
      [
        [5, 21],
        [9, 21],
      ],
      2,
    )
    cancelOptimize('pine-cancel')
    await pending
    expect(stopped).toBe(true)
    expect(read('pine-cancel').job).toMatchObject({ state: 'cancelled', rows: [{ index: 0 }] })
  })
})
