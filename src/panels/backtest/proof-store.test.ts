// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import * as pineOptimize from '../../analysis/pine/optimize'
import * as pineStudy from '../../analysis/pine/study'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import * as sources from '../../connections/sources/sources'
import * as funding from '../kit/order/funding-history'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { optimizeEntry, startOptimize, updateOptimize, usedSpans } from './optimize-store'
import { verify } from './proof-store'

const MINUTE = 60_000
const barAt = (time: number) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 })
const bars = Array.from({ length: 10 }, (_, at) => barAt((100 + at) * MINUTE))
const strategy = { commission_percent: 0.07, slippage_ticks: 3 }
const rates = [[0, 0.01]] as const
const exits = { stopLossPercent: 2, takeProfitPercent: null, maxHoldDays: null }
const request = { source: 's', slots: 0, inputs: [9, 21], bars, strategy, netRebalance: true, funding: rates, exits }
const run = {
  key: 'p',
  chartId: 'c',
  layerId: 'l',
  symbol: 'X-PERP.OKX',
  initialCapital: 1000,
  span: { slot: 'X-PERP.OKX|M1', from: 0, to: 0, days: null, capped: false, chart: false },
  basis: { adjust: 'none', source: 'service:okx' },
  times: bars.map((bar) => bar.time),
  request: request as unknown as BacktestRequest,
} as unknown as StrategyRun
const earlier = { from: 90 * MINUTE, to: 99 * MINUTE }
const result = (final: number, kind: 'ok' | 'missing' = 'ok') =>
  ({ trades: [], fills: [], skipped: [], equity: [1000, final], funding: { kind } }) as unknown as BacktestResult

const getBars = vi.fn(async ({ start, end }: { start: number; end: number }) =>
  Array.from({ length: 10 }, (_, at) => barAt((90 + at) * MINUTE)).filter(
    (bar) => bar.time >= start && bar.time <= end,
  ),
)
let sent: BacktestRequest[] = []

beforeEach(async () => {
  sent = []
  vi.spyOn(research, 'optimize').mockResolvedValue({ ok: true, value: null })
  vi.spyOn(sources, 'sourceById').mockReturnValue({ id: 'service:okx', feed: () => ({ getBars }) } as never)
  vi.spyOn(funding, 'loadFunding').mockResolvedValue([[1, 0.02]])
  updateOptimize('p', { proof: null })
  await startOptimize('p', run, [], [[5, 30]], 2)
})
afterEach(() => vi.restoreAllMocks())

const answer = (reply: (request: BacktestRequest) => BacktestResult) =>
  vi.spyOn(research, 'backtest').mockImplementation(async (body) => {
    sent.push(body)
    return { ok: true, value: reply(body) }
  })

describe('换一段再验', () => {
  it('两段除了行情和资金费历史，请求一模一样：同一组参数、同一套成本和离场规则', async () => {
    answer((body) => result(body.bars[0]!.time === 100 * MINUTE ? 1100 : 950))
    await verify('p', 0, earlier, () => null)
    expect(sent).toHaveLength(2)
    const [first, second] = sent.map(({ bars: _bars, funding: _funding, ...rest }) => rest)
    expect(first).toEqual(second)
    expect(first).toMatchObject({ inputs: [5, 30], strategy, exits, netRebalance: true })
    expect(sent.map((body) => body.bars[0]!.time)).toEqual([100 * MINUTE, 90 * MINUTE])
    expect(sent.map((body) => body.funding)).toEqual([rates, [[1, 0.02]]])
    const { proof } = optimizeEntry('p')
    expect(proof?.status).toMatchObject({
      kind: 'done',
      funding: 'same',
      before: { figures: { returnRate: 0.1 } },
      after: { figures: { profit: -50, from: 90 * MINUTE, to: 99 * MINUTE } },
    })
    expect(usedSpans(run).checked).toEqual([{ from: 90 * MINUTE, to: 100 * MINUTE - 1, combo: '[5,30]' }])
  })

  it('新的一段资金费历史不够：两段都改成不算，写明', async () => {
    answer((body) => result(1000, body.funding && body.bars[0]!.time < 100 * MINUTE ? 'missing' : 'ok'))
    await verify('p', 0, earlier, () => null)
    expect(sent.slice(2).map((body) => 'funding' in body)).toEqual([false, false])
    expect(optimizeEntry('p').proof?.status).toMatchObject({ kind: 'done', funding: 'short' })
  })

  it('换了周期、换过品种、删过图层：用过的都还算，大周期那根盖住的小周期也算', async () => {
    const spy = answer(() => result(1000))
    const DAY = 1440 * MINUTE
    const on = (key: string, symbol: string, frame: string, from: number, step: number, count: number) => ({
      ...run,
      key,
      symbol,
      span: { ...run.span!, slot: `${symbol}|${frame}` },
      request: {
        ...run.request!,
        source: 'z',
        bars: Array.from({ length: count }, (_, at) => barAt(from + at * step)),
      },
    })
    const daily = on('z1', 'X-PERP.OKX', 'D', 10 * DAY, DAY, 10)
    await startOptimize('z1', daily, [], [[5, 30]], 2)
    await startOptimize('z1', on('z1', 'Y-PERP.OKX', 'D', 0, DAY, 10), [], [[5, 30]], 2)
    const hourly = on('z2', 'X-PERP.OKX', 'H1', 8.5 * DAY, 60 * MINUTE, 24)
    await startOptimize('z2', hourly, [], [[5, 30]], 2)
    expect(usedSpans(hourly).spans).toHaveLength(2)
    // 最后一根日线是第 19 天，盖住那一整天的小时线。
    await verify('z2', 0, { from: 19 * DAY + 60 * MINUTE, to: 19 * DAY + 600 * MINUTE }, () => null)
    await verify('z2', 0, { from: 10 * DAY, to: 11 * DAY }, () => null)
    // 反过来：第 8 天的日线开盘在小时线之前，盖住了后半天。
    await startOptimize('z1', daily, [], [[5, 30]], 2)
    await verify('z1', 0, { from: 7 * DAY, to: 8 * DAY }, () => null)
    expect([optimizeEntry('z1').proof, optimizeEntry('z2').proof]).toEqual([null, null])
    expect(spy).not.toHaveBeenCalled()
    await verify('z2', 0, { from: 20 * DAY, to: 21 * DAY }, () => null)
    expect(optimizeEntry('z2').proof).not.toBeNull()
  })

  it('跟挑参数用过的重叠：不跑', async () => {
    const spy = answer(() => result(1000))
    await verify('p', 0, { from: 95 * MINUTE, to: 101 * MINUTE }, () => null)
    expect(spy).not.toHaveBeenCalled()
    expect(optimizeEntry('p').proof).toBeNull()
  })

  it('跑到一半重新优化：旧的那次不写回来', async () => {
    let release = () => {}
    vi.spyOn(research, 'backtest').mockImplementation(async () => {
      await new Promise<void>((done) => (release = done))
      return { ok: true, value: result(1000) }
    })
    const running = verify('p', 0, earlier, () => null)
    await vi.waitFor(() => expect(research.backtest).toHaveBeenCalled())
    await startOptimize('p', run, [], [[5, 30]], 2)
    release()
    updateOptimize('p', {})
    await Promise.race([running, new Promise((done) => setTimeout(done, 50))])
    expect(optimizeEntry('p').proof).toBeNull()
  })
})

describe('Pine 策略换一段再验', () => {
  it('两段按同一组 Pine 参数和已注入成本的源码运行并对比净值', async () => {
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
    ]
    const pineRun = {
      key: 'pine-proof',
      origin: 'pine' as const,
      chartId: 'c',
      layerId: 'lp',
      symbol: 'X-PERP.OKX',
      initialCapital: 1000,
      calendar: 'always' as const,
      span: { slot: 'X-PERP.OKX|M1', from: 0, to: 0, days: null, capped: false, chart: false },
      basis: { adjust: 'none', source: 'service:okx' },
      times: bars.map((bar) => bar.time),
      pineMarket: { bars, tickSize: 0.01 },
      pineScript: {
        source: '//@version=6\nstrategy("P", commission_value = 0.05)',
        rawSource: '//@version=6\nstrategy("P")',
        inputs: {},
        tick: 0.01,
        intervalMs: MINUTE,
        schema,
      },
    } as unknown as StrategyRun
    vi.spyOn(pineOptimize, 'optimizePine').mockResolvedValue({ ok: true })
    const rerunSpy = vi.spyOn(pineStudy, 'rerunPineStrategy').mockImplementation(async (_script, onBars) => ({
      ok: true,
      strategy: {
        initial_capital: 1000,
        trades: [],
        closed: 0,
        equity: onBars.map((_, index) =>
          index === onBars.length - 1 ? (onBars[0]!.time === 100 * MINUTE ? 1120 : 940) : 1000,
        ),
        open_profit: 0,
        margin: { long: 100, short: 100, declared: false },
        ruin: null,
        rejected: [],
      },
    }))
    updateOptimize('pine-proof', { proof: null })
    await startOptimize('pine-proof', pineRun, [{ index: 0, key: 'in_0', values: [5] }], [[5]], 2)
    await verify('pine-proof', 0, earlier, () => null)
    expect(rerunSpy).toHaveBeenCalledTimes(2)
    expect(rerunSpy.mock.calls.map(([script]) => script.inputs)).toEqual([{ in_0: 5 }, { in_0: 5 }])
    expect(rerunSpy.mock.calls.map(([, onBars]) => onBars[0]!.time)).toEqual([100 * MINUTE, 90 * MINUTE])
    expect(optimizeEntry('pine-proof').proof?.status).toMatchObject({
      kind: 'done',
      funding: 'same',
      before: { figures: { returnRate: 0.12 } },
      after: { figures: { profit: -60, from: 90 * MINUTE, to: 99 * MINUTE } },
    })
  })
})
