// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { research, type BacktestRequest, type BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { costEntry, rerunCosts, searchBreakEven, settledReport, spanOf, startCosts, updateCost } from './cost-store'

const request = {
  source: 's',
  bars: [],
  inputs: [],
  strategy: { commission_percent: 0, slippage_ticks: 0 },
  benchmark: { source: 'x', symbol: 'y', interval: 'D' },
} as unknown as BacktestRequest
const run = (key: string, symbol = 'X', configKey = '1') =>
  ({ key, symbol, configKey, request, status: { kind: 'done', result: result([0]) } }) as unknown as StrategyRun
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
    updateCost(run('b'), { settled: { commission: 0.03, slippage: 0 } })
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

  it('只有末根价格在变：不断开正在跑的，跑完接着跑最新那份', async () => {
    const replies: ((value: BacktestResult) => void)[] = []
    const asked: BacktestRequest[] = []
    vi.spyOn(research, 'backtest').mockImplementation((sent) => {
      asked.push(sent)
      return new Promise((resolve) => replies.push((value) => resolve({ ok: true, value })))
    })
    const at = (close: number) => {
      const bars = [{ time: 1, open: 100, high: 110, low: 90, close, volume: 1 }]
      return { ...run('d'), request: { ...request, bars } } as StrategyRun
    }
    expect(spanOf(at(110).request!)).not.toBe(spanOf(at(90).request!))
    const first = rerunCosts(at(110))
    void rerunCosts(at(100))
    void rerunCosts(at(90))
    replies[0]!(result([10]))
    await vi.waitFor(() => expect(replies).toHaveLength(2))
    replies[1]!(result([-10]))
    await first
    expect(asked.map((sent) => sent.bars[0]!.close)).toEqual([110, 90])
    expect(costEntry(at(90)).base?.result.equity).toEqual([-10])
  })
})

describe('手续费从哪儿起', () => {
  const at = (symbol: string, commissionUnset: boolean, commission_percent = 0) =>
    startCosts({
      symbol,
      commissionUnset,
      request: { ...request, strategy: { ...request.strategy, commission_percent } } as BacktestRequest,
    })

  it('明写 0 就是 0；没填的 OKX 永续按 0.05%，别处没填写 0', () => {
    expect(at('BTCUSDT-PERP.OKX', false)).toEqual({ commission: 0, slippage: 0, assumed: false })
    expect(at('BTCUSDT-PERP.OKX', true)).toEqual({ commission: 0.05, slippage: 0, assumed: true })
    expect(at('BTCUSDT-PERP.OKX', false, 0.02)).toMatchObject({ commission: 0.02, assumed: false })
    expect(at('BTCUSDT.OKX', true)).toMatchObject({ commission: 0, assumed: false })
  })
})

describe('几个品种一起回测', () => {
  it('每个品种各用自己的成本，不看选中的是谁；没跑好的不拿零成本顶替', async () => {
    const pair = ['BTC', 'ETH'].map((coin) => ({ ...run(coin, `${coin}USDT-PERP.OKX`), commissionUnset: true }))
    vi.spyOn(research, 'backtest').mockImplementation(async (sent) => ({
      ok: true,
      value: result([1000 - sent.strategy.commission_percent * 100]),
    }))
    const read = () =>
      pair.map((item) => {
        const { status } = settledReport(item, costEntry(item))
        return status.kind === 'done' ? status.result.equity : status.kind
      })
    expect(read()).toEqual(['running', 'running'])
    await Promise.all(pair.map(rerunCosts))
    expect(read()).toEqual([[995], [995]])
    updateCost(pair[0]!, { settled: { commission: 0.1, slippage: 0 } })
    await rerunCosts(pair[0]!)
    expect(read()).toEqual([[990], [995]])
  })
})

describe('换品种以后', () => {
  it('旧品种的请求晚到：不写，新的那份不动', async () => {
    const late: (() => void)[] = []
    const value = { net: 1, funding: null, commission: 0.02, exact: true, fixed: true }
    vi.spyOn(research, 'breakEven').mockImplementation(
      () => new Promise((resolve) => late.push(() => resolve({ ok: true, value }))),
    )
    vi.spyOn(research, 'backtest').mockResolvedValue({ ok: true, value: result([2]) })
    const [btc, eth] = [run('swap', 'BTCUSDT.OKX'), run('swap', 'ETHUSDT.OKX')]
    const search = searchBreakEven(btc)
    updateCost(eth, { history: 'none' })
    await rerunCosts(eth)
    late[0]!()
    await search
    expect(costEntry(eth)).toMatchObject({ history: 'none', base: { result: { equity: [2] } }, breakEven: null })
    expect(settledReport(eth, costEntry(eth)).status.kind).toBe('done')
  })

  it('旧品种排着队的请求轮到了：不发，也不动新的那份', async () => {
    const late: (() => void)[] = []
    const value = { net: 1, funding: null, commission: 0.02, exact: true, fixed: true }
    const asked = vi
      .spyOn(research, 'breakEven')
      .mockImplementation(() => new Promise((resolve) => late.push(() => resolve({ ok: true, value }))))
    vi.spyOn(research, 'backtest').mockResolvedValue({ ok: true, value: result([2]) })
    const [btc, eth] = [run('queue', 'BTCUSDT.OKX'), run('queue', 'ETHUSDT.OKX')]
    const search = searchBreakEven(btc)
    void searchBreakEven(btc)
    updateCost(eth, { history: 'none' })
    await rerunCosts(eth)
    late[0]!()
    await search
    expect(asked).toHaveBeenCalledTimes(1)
    expect(costEntry(eth)).toMatchObject({ history: 'none', base: { result: { equity: [2] } } })
  })
})

describe('资金费与平衡点', () => {
  it('历史到了就带进重跑和找平衡点；关了就不带', async () => {
    const back = vi.spyOn(research, 'backtest').mockResolvedValue({ ok: true, value: result([1]) })
    const value = { net: 1, funding: 0, commission: 0.02, exact: true, fixed: true }
    const search = vi.spyOn(research, 'breakEven').mockResolvedValue({ ok: true, value })
    const item = run('f', 'BTCUSDT-PERP.OKX')
    updateCost(item, { history: [[8, 0.01]] })
    await rerunCosts(item)
    await searchBreakEven(item)
    expect(back.mock.calls[0]![0].funding).toEqual([[8, 0.01]])
    expect(search.mock.calls[0]![0].funding).toEqual([[8, 0.01]])
    expect(costEntry(item)).toMatchObject({ breakEven: { value }, base: { funding: '1:8' } })
    updateCost(item, { funding: false })
    await rerunCosts(item)
    expect(back.mock.calls[1]![0]).not.toHaveProperty('funding')
  })
})
