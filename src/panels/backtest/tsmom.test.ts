// SPDX-License-Identifier: AGPL-3.0-only
import { BAR_FIELDS } from '@katanaview/script'
import { compileScript, runScript } from '@katanaview/script/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import { activateLocale } from '../../i18n/i18n'
import { BACKTEST_SETTING } from '../kit/order/backtest-setup'
import { askedFor, chartSlot } from '../kit/order/current-report'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { Settings } from '../kit/types'
import engine from './tsmom-engine.json'
import { checkLaunch, engineBar, oldRule, tsmomScript, TSMOM } from './tsmom'

beforeAll(() => activateLocale('zh-CN'))

const instrument = { base: 'BTC', quote: 'USDT', qtyStep: 0.0001, minQty: 0.0001 }
const script = tsmomScript(1000, instrument)
const layer = { id: 'l1', ref: SCRIPT_REF, script, hidden: false }
const chart = { id: 'c1', symbol: TSMOM.symbol, config: { settings: { timeframe: 'M1' }, layers: [layer] } }
const run: StrategyRun = {
  key: 'c1:l1',
  title: 'crypto_tsmom · 1000 USDT',
  signals: ['Long'],
  calendar: 'always',
  chartId: 'c1',
  layerId: layer.id,
  origin: 'script',
  symbol: TSMOM.symbol,
  initialCapital: 1000,
  times: [0, 60_000, 120_000, 180_000],
  status: { kind: 'done', result: { trades: [], fills: [], skipped: [], equity: [1000, 1000, 1000, 1001] } },
}

const spanOf = (slot: string, from = 0, to = 180_000) => ({ slot, from, to, days: null, capped: false, chart: false })
const saved = (setup: object): Settings => ({ timeframe: 'M1', [BACKTEST_SETTING]: JSON.stringify(setup) })

describe('时间序列动量', () => {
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
    expect(engine.params).toEqual({ bar: engineBar({ timeframe: 'M1' }), ...TSMOM.params })
    // 引擎的每一项参数回测都给了值（品种单独给），没有靠默认值蒙过去的。
    expect(Object.keys(engine.declared.params)).toEqual([...Object.keys(TSMOM.params), 'bar', 'instrument_id'].sort())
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

  /** 报告默认就是照图上现在这份算的；要一份旧的，在 change.run 里改。 */
  const launch = (
    change: { run?: Partial<StrategyRun>; settings?: Settings; layer?: object; symbol?: string } = {},
    exits?: Parameters<typeof checkLaunch>[3],
    lot: Parameters<typeof checkLaunch>[2] = instrument,
  ) => {
    const symbol = change.symbol ?? chart.symbol
    const settings = change.settings ?? { timeframe: 'M1' }
    const now = { ...layer, ...change.layer }
    return checkLaunch(
      {
        ...run,
        span: spanOf(chartSlot(symbol, settings)),
        asked: askedFor(now, undefined, 'script'),
        ...change.run,
      },
      { ...chart, symbol, config: { settings, layers: [now] } },
      lot,
      exits,
    )
  }
  const kinds = (...args: Parameters<typeof launch>) => launch(...args).blockers?.map((blocker) => blocker.kind)
  const none = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: null }
  const every = (step: number) => [0, step, 2 * step, 3 * step]

  it('都对得上才交给运行中心，带上图上的周期、本金和品种', () => {
    expect(launch().ready).toEqual({
      checked: { version: engine.version, declared: engine.declared, versions: engine.versions },
      strategyId: 'crypto_tsmom',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      symbol: 'BTCUSDT-PERP.OKX',
      params: {
        bar: '1-MINUTE-LAST-EXTERNAL',
        sides: 'long',
        capital: '1000',
        lookback: 1,
        vol_window: 2,
        vol_target: '0.2',
        max_leverage: '1',
      },
    })
    const more = { run: { initialCapital: 2500 }, layer: { script: tsmomScript(2500, instrument) } }
    expect(launch(more).ready?.params.capital).toBe('2500')
    // 别的 USDT 永续一样能启动，按它自己的步长。
    const lot = { base: 'ETH', quote: 'USDT', qtyStep: 0.001, minQty: 0.001 }
    const eth = {
      symbol: 'ETHUSDT-PERP.OKX',
      run: { symbol: 'ETHUSDT-PERP.OKX' },
      layer: { script: tsmomScript(1000, lot) },
    }
    expect(launch(eth, none, lot).ready).toMatchObject({
      instrumentId: 'ETH-USDT-SWAP.OKX',
      symbol: 'ETHUSDT-PERP.OKX',
    })
  })

  it('1 分钟到日线都能启动，周线、月线、自定义周期和非时间柱写明换哪个', () => {
    for (const [timeframe, step, bar] of [
      ['M15', 900_000, '15-MINUTE-LAST-EXTERNAL'],
      ['H1', 3_600_000, '1-HOUR-LAST-EXTERNAL'],
      ['H12', 43_200_000, '12-HOUR-LAST-EXTERNAL'],
      ['D', 86_400_000, '1-DAY-LAST-EXTERNAL'],
    ] as const)
      expect(launch({ settings: { timeframe }, run: { times: every(step) } }).ready?.params.bar).toBe(bar)
    for (const settings of [
      { timeframe: 'W' },
      { timeframe: 'MN' },
      { timeframe: 'H3' },
      { timeframe: 'M7' },
      { timeframe: 'S30' },
      { barType: 'renko' },
    ] as Settings[])
      expect([settings, kinds({ settings })]).toEqual([settings, ['timeframe']])
  })

  it('差什么写什么，几条一起差就一起列', () => {
    expect(kinds({ run: { title: 'MA cross' } })).toEqual(['strategy'])
    expect(kinds({ run: { origin: 'pine' } })).toEqual(['strategy'])
    expect(kinds({ symbol: '600519.XSHG' })).toEqual(['symbol'])
    expect(kinds({}, none, null)).toEqual(['source'])
    expect(kinds({ layer: { script: script.replace('Math.log', 'Math.exp') } })).toEqual(['script'])
    expect(kinds({}, none, { ...instrument, qtyStep: 0.01 })).toEqual(['script'])
    expect(kinds({ layer: { hidden: true } })).toEqual(['hidden'])
    for (const key of Object.keys(none)) {
      const exits = { ...none, [key]: 1 }
      // 刚清掉、报告还是旧的那份，也不能拿去启动。
      expect(kinds({ run: { exits } }, none)).toEqual(['exits'])
      expect(kinds({}, exits)).toEqual(['exits'])
    }
    expect(kinds({ settings: { timeframe: 'W' }, layer: { hidden: true } }, { ...none, maxHoldDays: 2 })).toEqual([
      'timeframe',
      'hidden',
      'exits',
    ])
    expect(kinds({ run: { status: { kind: 'absent' } } })).toEqual(['failed'])
    // 滑点、手续费只是回测怎么算钱，引擎按真实成交走，不拦。
    expect(launch({ run: { slippage: { ticks: 2, tick: '0.1' } } }, none).ready).not.toBeNull()
  })

  it('手里的报告不是图上现在这份，等它算完', () => {
    for (const change of [
      { status: { kind: 'running' } },
      { updating: true },
      { symbol: 'ETHUSDT-PERP.OKX' },
      { span: spanOf(`${TSMOM.symbol}|M5`) },
      { asked: askedFor({ ...layer, params: { lookback: 3 } }, undefined, 'script') },
      { times: [0, 60_000] },
    ] as Partial<StrategyRun>[])
      expect([change, kinds({ run: change })]).toEqual([change, ['running']])
  })

  it('改了区间或成本还没算完，旧报告不能拿去启动', () => {
    const slot = `${TSMOM.symbol}|M1`
    const spans = { [slot]: { from: 120_000, to: 180_000, days: 1 } }
    expect(kinds({ settings: saved({ spans }) })).toEqual(['running'])
    expect(launch({ settings: saved({ spans }), run: { span: spanOf(slot, 120_000) } }).ready).not.toBeNull()
    // 别的周期、别的品种存着的区间不相干。
    expect(launch({ settings: saved({ spans: { [`${TSMOM.symbol}|H1`]: spans[slot] } }) }).ready).not.toBeNull()
    for (const cost of [{ commission: 0.1 }, { slippage: 2 }, { funding: false as const }]) {
      const settings = saved({ costs: { [TSMOM.symbol]: cost } })
      expect(kinds({ settings })).toEqual(['running'])
      expect(launch({ settings, run: { asked: askedFor(layer, cost, 'script') } }).ready).not.toBeNull()
    }
    expect(launch({ settings: saved({ costs: { 'ETHUSDT-PERP.OKX': { commission: 0.1 } } }) }).ready).not.toBeNull()
  })

  it('行情没到或没取到时不说脚本过期；读不出本金就不给换', () => {
    // 这两种时候登的那份没有本金（publishWaiting）。
    const waiting = { initialCapital: 0, times: [], span: undefined, asked: undefined }
    expect(kinds({ run: { ...waiting, status: { kind: 'running' } } })).toEqual(['running'])
    expect(kinds({ run: { ...waiting, status: { kind: 'error', message: '没有 K 线' } } })).toEqual(['failed'])
    const changed = script.replace('Math.log', 'Math.exp')
    expect(launch({ layer: { script: changed } }).blockers).toEqual([{ kind: 'script', capital: 1000 }])
    const broke = JSON.stringify({ ...JSON.parse(changed), strategy: undefined })
    expect(launch({ layer: { script: broke } }).blockers).toEqual([{ kind: 'script', capital: null }])
  })

  it('默认的 5 分钟在设置里是省掉的，照样认得出周期', () => {
    expect(engineBar({})).toBe('5-MINUTE-LAST-EXTERNAL')
    expect(launch({ settings: {} }).ready?.params.bar).toBe('5-MINUTE-LAST-EXTERNAL')
  })

  it('调过的参数原样带进启动；报告还是旧参数算的就等；根数不够写明要几根', () => {
    const params = { lookback: 5, vol_window: 10, vol_target: 0.35, max_leverage: 2 }
    const times = Array.from({ length: 12 }, (_, index) => index * 60_000)
    const equity = times.map(() => 1000)
    const tuned = (inputs: number[], change: Partial<StrategyRun> = {}) =>
      launch({
        layer: { params },
        run: {
          times,
          status: { kind: 'done', result: { trades: [], fills: [], skipped: [], equity } },
          request: { inputs } as StrategyRun['request'],
          ...change,
        },
      })
    expect(tuned([5, 10, 0.35, 2]).ready?.params).toMatchObject({
      lookback: 5,
      vol_window: 10,
      vol_target: '0.35',
      max_leverage: '2',
      capital: '1000',
    })
    expect(tuned([1, 2, 0.2, 1], { asked: askedFor(layer, undefined, 'script') }).blockers).toEqual([
      { kind: 'running' },
    ])
    expect(tuned([5, 10, 0.35, 2], { times: run.times, status: run.status }).blockers).toEqual([
      { kind: 'bars', need: 12 },
    ])
  })

  it('旧引擎按日线年化：1 分钟差 38 倍，日线上一样', () => {
    expect(oldRule('M1')).toEqual({ perYear: 525_600, ratio: Math.sqrt(1440) })
    expect(oldRule('D')).toEqual({ perYear: 365, ratio: 1 })
  })
})
