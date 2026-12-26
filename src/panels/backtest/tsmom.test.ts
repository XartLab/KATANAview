// SPDX-License-Identifier: AGPL-3.0-only
import { BAR_FIELDS } from '@katanaview/script'
import { compileScript, runScript } from '@katanaview/script/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import { activateLocale } from '../../i18n/i18n'
import type { StrategyRun } from '../kit/order/strategy-runs'
import engine from './tsmom-engine.json'
import { isOutdatedTsmom, tsmomScript, tsmomHandoff, TSMOM } from './tsmom'

beforeAll(() => activateLocale('zh-CN'))

const instrument = { qtyStep: 0.0001, minQty: 0.0001 }
const script = tsmomScript(1000, instrument)
const layer = { id: 'l1', ref: SCRIPT_REF, script, hidden: false }
const chart = { id: 'c1', symbol: TSMOM.symbol, config: { settings: { timeframe: 'M1' }, layers: [layer] } }
const run: StrategyRun = {
  key: 'c1:l1',
  title: 'crypto_tsmom · 1000 USDT',
  signals: ['Long'],
  chartId: 'c1',
  layerId: layer.id,
  origin: 'script',
  symbol: TSMOM.symbol,
  initialCapital: 1000,
  times: [0, 60_000, 120_000, 180_000],
  status: { kind: 'done', result: { trades: [], fills: [], skipped: [], equity: [1000, 1000, 1000, 1001] } },
}

describe('时间序列动量', () => {
  it('旧版本加的动量图层认得出来，提示重新选策略；现在这份和别的策略不提示', () => {
    const withScript = (item: string) => ({
      ...chart,
      config: { ...chart.config, layers: [{ ...layer, script: item }] },
    })
    const old = script.replace('Lookback bars', 'old')
    expect(isOutdatedTsmom(run, chart, instrument)).toBe(false)
    expect(isOutdatedTsmom(run, withScript(old), instrument)).toBe(true)
    expect(tsmomHandoff(run, withScript(old), instrument)).toBeNull()
    // 小时线、日线上的旧脚本不能启动，回测也是错的，一样提示。
    const hourly = { ...withScript(old), config: { ...withScript(old).config, settings: { timeframe: 'H1' } } }
    expect(isOutdatedTsmom(run, hourly, instrument)).toBe(true)
    expect(isOutdatedTsmom({ ...run, title: 'MA cross' }, withScript(old), instrument)).toBe(false)
  })

  it('编译并逐根跑实际回测脚本，波动按 K 线周期年化，跌或平时平仓', async () => {
    const parsed = parseScript(script)
    if (!parsed.ok) throw new Error(parsed.problems.join(' '))
    expect(parsed.definition.strategy?.initial_capital).toBe(1000)
    const compiled = await compileScript(parsed.definition.source)
    if (!compiled.ok) throw new Error(compiled.error)
    const DAY = 86_400_000
    const runBars = (closes: number[], inputs = [1, 2, 0.2, 1], timeOf = (i: number) => i * DAY) => {
      const packed = new Float64Array(closes.length * BAR_FIELDS)
      closes.forEach((p, i) => packed.set([timeOf(i), p, p, p, p, 1], i * BAR_FIELDS))
      return runScript(compiled.module, packed, 1, Float64Array.from(inputs)).intents
    }
    const vol = Math.log(1.1) * Math.sqrt(365 / 2)
    expect(runBars([100, 100, 110, 110])).toEqual([
      { bar: 2, kind: 'entry', signal: 0, direction: 1, qty: Math.floor(((1000 * 0.2) / vol / 110) * 1e4) / 1e4 },
      { bar: 3, kind: 'close', signal: 0 },
    ])
    expect(runBars([100000, 100001, 100002, 100003, 100000])).toEqual([
      { bar: 2, kind: 'entry', signal: 0, direction: 1, qty: 0.0099 },
      { bar: 4, kind: 'close', signal: 0 },
    ])
    expect(runBars([100, 99])).toEqual([])
    expect(runBars([100, 99, 98])).toEqual([])
    expect(runBars([100, 100, 110, 121])).toEqual([
      { bar: 2, kind: 'entry', signal: 0, direction: 1, qty: 1.4121 },
      { bar: 3, kind: 'close', signal: 0 },
      { bar: 3, kind: 'entry', signal: 0, direction: 1, qty: 8.2644 },
    ])
    // 1 分钟一年 525600 根，同样的涨跌年化出来大 √1440 倍，仓位小同样倍数；中间缺几根，周期照样认得出。
    const minute = Math.log(1.1) * Math.sqrt(525_600 / 2)
    const small = Math.floor(((1000 * 0.2) / minute / 110) * 1e4) / 1e4
    for (const at of [0, 1, 2])
      expect(
        runBars([100, 100, 110], undefined, (i) => (i + (i > at ? 0 : -5)) * 60_000),
        `第 ${at} 根后缺 5 根`,
      ).toEqual([{ bar: 2, kind: 'entry', signal: 0, direction: 1, qty: small }])
    // 看三根、波动窗口三根：前三根不动；第 3 根收盘比第 0 根高，仓位按三个对数收益的样本标准差定。
    const returns = [Math.log(1.02), Math.log(101 / 102), Math.log(105 / 101)]
    const mean = (returns[0]! + returns[1]! + returns[2]!) / 3
    const spread = returns.reduce((total, value) => total + (value - mean) ** 2, 0)
    const wide = Math.sqrt(spread / 2) * Math.sqrt(365)
    expect(runBars([100, 102, 101, 105, 90], [3, 3, 0.5, 2])).toEqual([
      { bar: 3, kind: 'entry', signal: 0, direction: 1, qty: Math.floor(((1000 * 0.5) / wide / 105) * 1e4) / 1e4 },
      { bar: 4, kind: 'close', signal: 0 },
    ])
  })

  // 对照数据由 scripts/tsmom_engine_golden.py 跑引擎源码的 on_bar 生成；规则变了重新生成，这条就红。
  it('同一串收盘价，脚本和引擎源码每根收盘后的仓位一样（#3198）', async () => {
    expect(engine.params).toEqual(TSMOM.params)
    // 引擎的每一项参数回测都给了值（品种单独给），没有靠默认值蒙过去的。
    expect(Object.keys(engine.declared.params)).toEqual([...Object.keys(TSMOM.params), 'instrument_id'].sort())
    const parsed = parseScript(script)
    if (!parsed.ok) throw new Error(parsed.problems.join(' '))
    const compiled = await compileScript(parsed.definition.source)
    if (!compiled.ok) throw new Error(compiled.error)
    // 默认参数和几组调过的（#1105），各在 1 分钟、1 小时、日线上对（#3220）。
    const steps: Record<string, number> = { MINUTE: 60_000, HOUR: 3_600_000, DAY: 86_400_000 }
    expect(new Set(engine.runs.map((item) => item.params.bar)).size).toBe(3)
    for (const { params, lots } of engine.runs) {
      const { bar, lookback, vol_window, vol_target, max_leverage } = { ...engine.params, ...params }
      const step = steps[bar.split('-')[1]!]!
      const packed = new Float64Array(engine.closes.length * BAR_FIELDS)
      engine.closes.forEach((p, i) => packed.set([i * step, p, p, p, p, 1], i * BAR_FIELDS))
      const inputs = [lookback, vol_window, Number(vol_target), Number(max_leverage)]
      const held = engine.closes.map(() => 0)
      for (const intent of runScript(compiled.module, packed, 1, Float64Array.from(inputs)).intents)
        held.fill(intent.kind === 'entry' ? (intent.qty ?? Number.NaN) : 0, intent.bar)
      expect(held.some((lot) => lot > 0)).toBe(true)
      expect(held, JSON.stringify(params)).toEqual(lots.split(' ').map(Number))
    }
  })

  it('止损、止盈、持有期限和滑点不能静默丢弃，重算前后均拒绝移交', () => {
    const none = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: null }
    for (const key of Object.keys(none)) {
      const exits = { ...none, [key]: 1 }
      expect(tsmomHandoff({ ...run, exits }, chart, instrument)).toBeNull()
      expect(tsmomHandoff(run, chart, instrument, { exits, slippageTicks: null })).toBeNull()
    }
    expect(tsmomHandoff({ ...run, slippage: { ticks: 2, tick: '0.1' } }, chart, instrument)).toBeNull()
    expect(tsmomHandoff(run, chart, instrument, { exits: none, slippageTicks: 2 })).toBeNull()
    expect(tsmomHandoff(run, chart, instrument, { exits: none, slippageTicks: 0 })).not.toBeNull()
  })

  it('匹配完整脚本、图表、周期与成功报告才交给运行中心，带上研究本金', () => {
    const handoff = tsmomHandoff(run, chart, instrument)
    expect(handoff).toEqual({
      checked: { version: engine.version, declared: engine.declared, versions: engine.versions },
      strategyId: 'crypto_tsmom',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      symbol: 'BTCUSDT-PERP.OKX',
      params: {
        bar: '1-MINUTE-LAST-INTERNAL',
        sides: 'long',
        capital: '1000',
        lookback: 1,
        vol_window: 2,
        vol_target: '0.2',
        max_leverage: '1',
      },
    })
    const changed = {
      ...chart,
      config: { ...chart.config, layers: [{ ...layer, script: script.replace('Math.log', 'Math.exp') }] },
    }
    expect(tsmomHandoff(run, changed, instrument)).toBeNull()
    expect(tsmomHandoff(run, { ...chart, symbol: 'ETHUSDT-PERP.OKX' }, instrument)).toBeNull()
    expect(
      tsmomHandoff(run, { ...chart, config: { ...chart.config, settings: { timeframe: 'M5' } } }, instrument),
    ).toBeNull()
    expect(tsmomHandoff({ ...run, times: [0, 300_000, 600_000, 900_000] }, chart, instrument)).toBeNull()
    expect(tsmomHandoff({ ...run, times: [] }, chart, instrument)).toBeNull()
    expect(tsmomHandoff({ ...run, status: { kind: 'absent' } }, chart, instrument)).toBeNull()
    expect(tsmomHandoff({ ...run, initialCapital: 2500 }, chart, instrument)).toBeNull()
    const updated = {
      ...chart,
      config: { ...chart.config, layers: [{ ...layer, script: tsmomScript(2500, instrument) }] },
    }
    expect(tsmomHandoff({ ...run, initialCapital: 2500 }, updated, instrument)?.params.capital).toEqual('2500')
    expect(tsmomHandoff(run, chart, { qtyStep: 0.01 })).toBeNull()
  })

  it('调过的参数原样带进启动；报告还是旧参数算的时候不给启动', () => {
    const params = { lookback: 5, vol_window: 10, vol_target: 0.35, max_leverage: 2 }
    const tuned = { ...chart, config: { ...chart.config, layers: [{ ...layer, params }] } }
    const times = Array.from({ length: 12 }, (_, index) => index * 60_000)
    const request = (inputs: number[]) => ({ inputs }) as StrategyRun['request']
    const done: StrategyRun = {
      ...run,
      times,
      status: { kind: 'done', result: { trades: [], fills: [], skipped: [], equity: times.map(() => 1000) } },
    }
    const handoff = (inputs: number[]) => tsmomHandoff({ ...done, request: request(inputs) }, tuned, instrument)
    expect(handoff([5, 10, 0.35, 2])?.params).toMatchObject({
      lookback: 5,
      vol_window: 10,
      vol_target: '0.35',
      max_leverage: '2',
      capital: '1000',
    })
    expect(handoff([1, 2, 0.2, 1])).toBeNull()
    expect(tsmomHandoff({ ...run, request: request([5, 10, 0.35, 2]) }, tuned, instrument)).toBeNull()
  })
})
