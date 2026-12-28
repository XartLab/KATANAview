// SPDX-License-Identifier: AGPL-3.0-only
import { launchRecordSchema } from '@katanaview/market/wire/engine-launch'
import { describe, expect, it } from 'vite-plus/test'
import { SCRIPT_REF } from '../../analysis/script/definition'
import { BACKTEST_SETTING } from '../kit/order/backtest-setup'
import { askedFor, chartSlot, stillReported } from '../kit/order/current-report'
import { NO_EXITS, type StrategyRun } from '../kit/order/strategy-runs'
import type { Settings } from '../kit/types'
import { launchBacktest } from './launch-record'
import type { OptimizeEntry } from './optimize-store'

const SYMBOL = 'BTCUSDT-PERP.OKX'
const slot = chartSlot(SYMBOL, { timeframe: 'M1' })
const span = { slot, from: 0, to: 180_000, days: null, capped: false, chart: false }
const settings: Settings = { timeframe: 'M1', [BACKTEST_SETTING]: JSON.stringify({ spans: { [slot]: span } }) }
const layer = { id: 'l1', ref: SCRIPT_REF, script: 'plot(close)', hidden: false }
const chart = { id: 'c1', symbol: SYMBOL, config: { settings, layers: [layer] } }
const request = { source: 'plot(close)', inputs: [1, 2] } as StrategyRun['request']
const run: StrategyRun = {
  key: 'c1:l1',
  title: '',
  signals: [],
  calendar: 'always',
  chartId: 'c1',
  layerId: 'l1',
  origin: 'script',
  symbol: SYMBOL,
  initialCapital: 1000,
  times: [0, 60_000, 120_000, 180_000],
  asked: askedFor(layer, undefined, 'script'),
  span,
  request,
  basis: { adjust: 'none', source: 'service:okx' } as StrategyRun['basis'],
  costs: { commission: 0.05, commissionFrom: 'venue', slippage: 0, slippageFrom: 'none', funding: 'wanted' },
  status: {
    kind: 'done',
    result: {
      trades: [],
      fills: [],
      skipped: [],
      equity: [1000, 1100, 990, 1050],
      funding: { kind: 'missing' },
    } as never,
  },
}
const none = { job: null, tried: { key: '', count: 0 } } as Pick<OptimizeEntry, 'job' | 'tried'>
const bars = run.times.map((time) => ({ time }))
const tuning = (job: object, source = 'plot(close)', count = 24) =>
  ({ job: { request: { source, bars }, run, split: 2, ...job }, tried: { key: '', count } }) as never
const tuned = (combos: number[][], source = 'plot(close)') =>
  tuning({ combos, total: combos.length, rows: combos.map((_, index) => ({ index })) }, source)

describe('从回测启动带走的凭据', () => {
  it('笔数只数平了的，跟报告和优化表同一个数', () => {
    const trades = [
      { pnl: 1, commission: 0, open: false },
      { pnl: 2, commission: 0, open: true },
    ]
    const held = { ...run, status: { kind: 'done', result: { trades, equity: [1000, 1003] } } } as never
    expect(launchBacktest(held, settings, none)?.result.trades).toBe(1)
  })

  it('记下结果、区间、数据和成本；存得进服务', () => {
    const backtest = launchBacktest(run, settings, none)
    expect(backtest).toMatchObject({
      timeframe: 'M1',
      from: 0,
      to: 180_000,
      bars: 4,
      source: 'service:okx',
      costs: { commission: 0.05, funding: 'wanted', fundingShort: true },
      result: { profit: 50, profitRate: 0.05, drawdown: 110, drawdownRate: 0.1, trades: 0 },
      tuning: null,
    })
    const record = { strategyId: 's', instrument: 'i', symbol: SYMBOL, params: {}, changed: {}, backtest }
    expect(launchRecordSchema.parse(record)).toEqual(record)
  })

  it('这组参数在优化里跑过才写试过几组、样本怎么切', () => {
    const of = (...args: Parameters<typeof tuned>) => launchBacktest(run, settings, tuned(...args))?.tuning
    expect(
      of([
        [3, 4],
        [1, 2],
      ]),
    ).toEqual({ tried: 24, from: 0, split: 120_000, to: 180_000 })
    expect(of([[3, 4]])).toBeNull()
    expect(of([[1, 2]], '别的脚本')).toBeNull()
  })

  it('没跑完的不算：一组没完成、只有附带的原参数、这组出错的都不写；取消到一半写完成了几组', () => {
    const of = (job: object, count: number) => launchBacktest(run, settings, tuning(job, undefined, count))?.tuning
    const range = [
      [2, 2],
      [3, 2],
    ]
    const kept = { combos: [...range, [1, 2]], total: 2, state: 'cancelled' }
    expect(of({ ...kept, rows: [] }, 0)).toBeNull()
    expect(of({ ...kept, rows: [{ index: 0 }, { index: 2 }] }, 1)).toBeNull()
    const grid = { combos: [[1, 2], ...range], total: 3, state: 'cancelled' }
    expect(of({ ...grid, rows: [] }, 0)).toBeNull()
    expect(of({ ...grid, rows: [{ index: 0, error: 'x' }] }, 1)).toBeNull()
    expect(of({ ...grid, rows: [{ index: 1 }, { index: 0 }] }, 2)).toMatchObject({ tried: 2 })
  })

  it('图上还是那份才回得去；改了条件、藏起来、换了品种都不是', () => {
    const { report } = launchBacktest(run, settings, none)!
    const env = { exits: NO_EXITS, source: 'service:okx' as string | null }
    const now = (change: object = {}, symbol = SYMBOL, next: Settings = settings, use: Partial<typeof env> = {}) =>
      stillReported(
        report,
        { ...chart, symbol, config: { settings: next, layers: [{ ...layer, ...change }] } },
        { ...env, ...use },
      )
    expect(now()).toBe(true)
    expect(now({ hidden: true })).toBe(false)
    expect(now({ params: { a: 1 } })).toBe(false)
    expect(now({}, 'ETHUSDT-PERP.OKX')).toBe(false)
    expect(now({}, SYMBOL, { ...settings, timeframe: 'H1' })).toBe(false)
    const other = { spans: { [slot]: { ...span, from: 60_000 } } }
    expect(now({}, SYMBOL, { ...settings, [BACKTEST_SETTING]: JSON.stringify(other) })).toBe(false)
    // 本金、手续费写在脚本里；用户改的成本、离场规则、换了数据源也都会改变撮合结果。
    expect(now({ script: 'plot(open)' })).toBe(false)
    for (const costs of [{ commission: 0.1 }, { slippage: 2 }, { funding: false }]) {
      const setup = { spans: { [slot]: span }, costs: { [SYMBOL]: costs } }
      expect(now({}, SYMBOL, { ...settings, [BACKTEST_SETTING]: JSON.stringify(setup) }), JSON.stringify(costs)).toBe(
        false,
      )
    }
    for (const rule of ['stopLossPercent', 'takeProfitPercent', 'maxHoldDays'])
      expect(now({}, SYMBOL, settings, { exits: { ...NO_EXITS, [rule]: 1 } }), rule).toBe(false)
    expect(now({}, SYMBOL, settings, { source: 'service:sim' })).toBe(false)
    expect(now({}, SYMBOL, settings, { source: null })).toBe(false)
  })
})
