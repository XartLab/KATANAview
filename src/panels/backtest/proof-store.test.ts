// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import * as sources from '../../connections/sources/sources'
import * as funding from '../kit/order/funding-history'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { optimizeEntry, startOptimize, updateOptimize } from './optimize-store'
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
const earlier = { from: 90 * MINUTE, to: 100 * MINUTE - 1 }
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
  updateOptimize('p', { used: { key: '', spans: [], checked: [] } })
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
    const { proof, used } = optimizeEntry('p')
    expect(proof?.status).toMatchObject({
      kind: 'done',
      funding: 'same',
      before: { figures: { returnRate: 0.1 } },
      after: { figures: { profit: -50, from: 90 * MINUTE, to: 99 * MINUTE } },
    })
    expect(used.checked).toEqual([{ ...earlier, combo: '[5,30]' }])
  })

  it('新的一段资金费历史不够：两段都改成不算，写明', async () => {
    answer((body) => result(1000, body.funding && body.bars[0]!.time < 100 * MINUTE ? 'missing' : 'ok'))
    await verify('p', 0, earlier, () => null)
    expect(sent.slice(2).map((body) => 'funding' in body)).toEqual([false, false])
    expect(optimizeEntry('p').proof?.status).toMatchObject({ kind: 'done', funding: 'short' })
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
