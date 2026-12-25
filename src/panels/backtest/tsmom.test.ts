// SPDX-License-Identifier: AGPL-3.0-only
import { BAR_FIELDS } from '@katanaview/script'
import { compileScript, runScript } from '@katanaview/script/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import { activateLocale } from '../../i18n/i18n'
import type { StrategyRun } from '../kit/order/strategy-runs'
import engine from './tsmom-engine.json'
import { tsmomScript, tsmomHandoff, TSMOM } from './tsmom'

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
  it('编译并逐根跑实际回测脚本，两期样本波动按引擎的 365 年化，跌或平时平仓', async () => {
    const parsed = parseScript(script)
    if (!parsed.ok) throw new Error(parsed.problems.join(' '))
    expect(parsed.definition.strategy?.initial_capital).toBe(1000)
    const compiled = await compileScript(parsed.definition.source)
    if (!compiled.ok) throw new Error(compiled.error)
    const runBars = (closes: number[]) => {
      const packed = new Float64Array(closes.length * BAR_FIELDS)
      closes.forEach((p, i) => packed.set([i * 60_000, p, p, p, p, 1], i * BAR_FIELDS))
      return runScript(compiled.module, packed, 1, new Float64Array()).intents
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
  })

  // 对照数据由 scripts/tsmom_engine_golden.py 跑引擎源码的 on_bar 生成；引擎升版后跑它，规则变了这条就红。
  it('同一串收盘价，脚本和引擎源码每根收盘后的仓位一样（#3198）', async () => {
    expect(engine.params).toEqual(TSMOM.params)
    expect(engine.version).toBe(TSMOM.checkedVersion)
    // 引擎的每一项参数回测都给了值（品种单独给），没有靠默认值蒙过去的。
    expect(engine.engineParams).toEqual([...Object.keys(TSMOM.params), 'instrument_id'].sort())
    const parsed = parseScript(script)
    if (!parsed.ok) throw new Error(parsed.problems.join(' '))
    const compiled = await compileScript(parsed.definition.source)
    if (!compiled.ok) throw new Error(compiled.error)
    const packed = new Float64Array(engine.closes.length * BAR_FIELDS)
    engine.closes.forEach((p, i) => packed.set([i * 60_000, p, p, p, p, 1], i * BAR_FIELDS))
    const held = engine.closes.map(() => 0)
    for (const intent of runScript(compiled.module, packed, 1, new Float64Array()).intents)
      held.fill(intent.kind === 'entry' ? (intent.qty ?? Number.NaN) : 0, intent.bar)
    expect(held).toEqual(engine.lots.map(Number))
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
      checkedVersion: engine.version,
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
})
