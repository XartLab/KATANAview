// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { SCRIPT_REF } from '../../analysis/script/definition'
import type { StrategyOptions, StrategyRun } from '../kit/order/strategy-runs'
import type { Layer, PanelInstance } from '../kit/types'
import { declared, version, versions } from './tsmom-engine.json'

// 照 k-atana backend/app/strategies/crypto_tsmom/{strategy.py,strategy.toml} 写的分钟研究参数（#3082）。
// 波动率按 K 线周期年化，同引擎的 bars_per_year（k-atana#3895，#3220）：1 分钟一年 525600 根，日线 365 根。
// 要启动哪一版由引擎的策略清单说了算（#3198）。两边规则一致靠 tsmom-engine.json 守：引擎源码逐根算出的仓位，单测拿它对这里的脚本。
export const TSMOM = {
  strategyId: 'crypto_tsmom',
  /**
   * 脚本上次跟引擎哪份代码对过仓位，那时引擎怎么说明自己的规则（scripts/tsmom_engine_golden.py 写的）。启动前拿它跟引擎现在的比。
   * versions 是引擎历史上每份代码的版本号，按规则跟脚本一不一样分好。
   */
  checked: { version, declared, versions },
  symbol: 'BTCUSDT-PERP.OKX',
  instrumentId: 'BTC-USDT-SWAP.OKX',
  params: {
    bar: '1-MINUTE-LAST-INTERNAL',
    sides: 'long',
    lookback: 1,
    vol_window: 2,
    vol_target: '0.2',
    max_leverage: '1',
    capital: '1000',
  },
} as const

type Lot = Pick<Instrument, 'qtyStep' | 'minQty'>
type Chart = Pick<PanelInstance, 'id' | 'symbol'> & { config: Pick<PanelInstance['config'], 'layers' | 'settings'> }

/** 看多远、波动窗口最多几根（起步值，待定）：脚本里的缓冲按它开。引擎不限。 */
const MAX_WINDOW = 500
/** 加密全年无休，一年 365 天。 */
const YEAR_MS = 365 * 86_400_000

// 脚本拿不到图表周期，用见过的最小间隔当周期：中间缺几根不影响。
// 算法与先后照引擎 target_weight 的 sign 分支。四个参数是脚本的输入，图层设置和参数优化（#1105）都能调。
// OKX 目录已将步长和最小量换成基础币。
// 回放撮合只接受进、平，同向调整按净变化量取整，再用平仓、重新进场表达目标仓位。
export function tsmomScript(capital: number, { qtyStep = 0, minQty = 0 }: Lot): string {
  const { lookback, vol_window, vol_target, max_leverage } = TSMOM.params
  return JSON.stringify({
    title: `${TSMOM.strategyId} · ${capital} USDT`,
    overlay: true,
    inputs: [
      { key: 'lookback', title: 'Lookback bars', type: 'int', default: lookback, min: 1, max: MAX_WINDOW },
      { key: 'vol_window', title: 'Volatility window', type: 'int', default: vol_window, min: 2, max: MAX_WINDOW },
      {
        key: 'vol_target',
        title: 'Target volatility',
        type: 'float',
        default: Number(vol_target),
        min: 0.01,
        max: 10,
        step: 0.05,
      },
      {
        key: 'max_leverage',
        title: 'Max leverage',
        type: 'float',
        default: Number(max_leverage),
        min: 0.1,
        max: 10,
        step: 0.1,
      },
    ],
    outputs: [{ title: 'Target BTC', kind: 'none' }],
    strategy: { initial_capital: capital, qty_type: 'cash', qty_value: capital, signals: ['Long'] },
    source: `const SIZE: i32 = ${MAX_WINDOW + 1}
const closes = new StaticArray<f64>(SIZE)
const returns = new StaticArray<f64>(SIZE)
let count: i32 = 0
let last: f64 = 0
let period: f64 = 0
let lots: f64 = 0
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const lookback = <i32>input(0)
  const window = <i32>input(1)
  if (count > 0 && (period == 0 || time - last < period)) period = time - last
  last = time
  closes[count % SIZE] = close
  if (count > 0) returns[count % SIZE] = Math.log(close / closes[(count - 1) % SIZE])
  count++
  if (count <= max(lookback, window)) return
  let mean: f64 = 0
  for (let i = window; i > 0; i--) mean += returns[(count - i) % SIZE]
  mean /= window
  let spread: f64 = 0
  for (let i = window; i > 0; i--) spread += (returns[(count - i) % SIZE] - mean) ** 2
  const vol = Math.sqrt(spread / (window - 1)) * Math.sqrt(${YEAR_MS}.0 / period)
  const maxWeight = input(3)
  const weight = vol == 0 ? maxWeight : Math.min(input(2) / vol, maxWeight)
  const target = close / closes[(count - 1 - lookback) % SIZE] - 1 > 0 ? weight * ${capital} / close : 0.0
  const scale: f64 = ${qtyStep > 0 ? 1 / qtyStep : 1}
  const delta = target * scale - lots
  const change = ${qtyStep > 0 ? 'Math.trunc(delta)' : 'delta'}
  if (change != 0 && Math.abs(change) / scale >= ${minQty}) {
    if (lots > 0) strategyClose(0)
    lots += change
    if (lots > 0) strategyEntry(0, 1, lots / scale)
  }
  out(0, lots / scale)
}`,
  })
}

/** 这个图层现在填的四个参数，写法照引擎（小数是字符串）。 */
export function tsmomParams(layer: Pick<Layer, 'params'>) {
  const of = (key: 'lookback' | 'vol_window' | 'vol_target' | 'max_leverage') =>
    layer.params?.[key] ?? TSMOM.params[key]
  return {
    ...TSMOM.params,
    lookback: Number(of('lookback')),
    vol_window: Number(of('vol_window')),
    vol_target: String(of('vol_target')),
    max_leverage: String(of('max_leverage')),
  }
}

export function isMinuteChart(chart: Chart) {
  const { barType = 'time', timeframe } = chart.config.settings
  return chart.symbol === TSMOM.symbol && barType === 'time' && timeframe === 'M1'
}

/**
 * 图上这份动量策略的脚本跟现在生成的不一样：旧版本加的，或手改过。启动只认现在这份，要重新选一次策略。
 * 小时线和日线不能启动，但旧脚本的回测一样是错的，也要提示。
 */
export function isOutdatedTsmom(run: StrategyRun, chart: Chart, lot: Lot): boolean {
  const script = chart.config.layers.find((item) => item.id === run.layerId)?.script
  return (
    chart.symbol === TSMOM.symbol &&
    run.title.startsWith(`${TSMOM.strategyId} · `) &&
    !!script &&
    script !== tsmomScript(run.initialCapital, lot)
  )
}

// 当前引擎没有对应的离场参数。设置更新到报告重算完成之间，也不能用旧报告启动。
export function hasBacktestRules(run: StrategyRun, current?: Pick<StrategyOptions, 'exits' | 'slippageTicks'>) {
  return (
    [run.exits, current?.exits].some((rules) => rules && Object.values(rules).some((x) => x != null)) ||
    (run.slippage?.ticks ?? 0) > 0 ||
    (current?.slippageTicks ?? 0) > 0
  )
}

/** 不按脚本名认策略。切周期后上次报告可能仍在，另查成交所需的下一根与实际分钟间距。 */
export function tsmomHandoff(
  run: StrategyRun,
  chart: Chart,
  lot: Lot,
  current?: Pick<StrategyOptions, 'exits' | 'slippageTicks'>,
) {
  if (hasBacktestRules(run, current)) return null
  const { status, times } = run
  if (
    run.origin !== 'script' ||
    run.chartId !== chart.id ||
    run.symbol !== chart.symbol ||
    !isMinuteChart(chart) ||
    status.kind !== 'done' ||
    status.result.equity.length !== times.length ||
    !times.some((time, i) => i > 0 && time - times[i - 1]! === 60_000)
  )
    return null
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  if (!layer || layer.hidden || layer.ref !== SCRIPT_REF || layer.script !== tsmomScript(run.initialCapital, lot))
    return null
  const params = tsmomParams(layer)
  // 改了参数、报告还没重算完时，手里的是旧参数的报告。
  const tested = run.request?.inputs
  const wanted = [params.lookback, params.vol_window, Number(params.vol_target), Number(params.max_leverage)]
  if (tested && !tested.every((value, index) => value === wanted[index])) return null
  if (times.length < Math.max(params.lookback, params.vol_window) + 2) return null
  return { ...TSMOM, params: { ...params, capital: String(run.initialCapital) } }
}
