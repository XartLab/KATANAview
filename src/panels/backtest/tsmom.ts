// SPDX-License-Identifier: AGPL-3.0-only
import { frameMs, parseFrame } from '@katanaview/market/frames'
import type { Instrument } from '@katanaview/market/instruments'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import type { BacktestExits } from '../../connections/sources/research'
import { chartFrame } from '../kit/chart-interval'
import { reportState } from '../kit/order/current-report'
import type { StrategyRun } from '../kit/order/strategy-runs'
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
  /** 图上不是 OKX 的 USDT 永续时，换到这个品种。 */
  symbol: 'BTCUSDT-PERP.OKX',
  params: {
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

/** 引擎跑得了的品种：OKX 的 USDT 永续。仓位按币数算，合约乘数由引擎换算，哪个币都一样。 */
export const isTsmomSymbol = (symbol: string | null) => symbol?.endsWith('USDT-PERP.OKX') ?? false

const UNITS = { M: ['MINUTE', [1, 3, 5, 15, 30]], H: ['HOUR', [1, 2, 4, 6, 12]], D: ['DAY', [1]] } as const

/**
 * 图表周期 → 引擎的 K 线写法；引擎跑不了的周期（周线、月线、自定义周期、非时间柱）是 null。
 * 都订交易所的 K 线（EXTERNAL）：引擎自己聚合的（INTERNAL）收盘价会缺最后一段（k-atana bar_feed.py，2026-12-25 实测）。
 * 能订哪些照 OKX 的 K 线频道；6 小时以上的频道按北京时间切，引擎用 1 小时线按 UTC 合成（data_watch.py），跟回测的切点一样，
 * 最大到日线。
 */
export function engineBar(settings: Chart['config']['settings']): string | null {
  const id = chartFrame(settings)
  const frame = id === null ? null : parseFrame(id)
  if (!frame || !(frame.unit in UNITS)) return null
  const [name, sizes] = UNITS[frame.unit as keyof typeof UNITS]
  return (sizes as readonly number[]).includes(frame.n) ? `${frame.n}-${name}-LAST-EXTERNAL` : null
}

/** 旧引擎固定按日线年化（√365），其他周期上波动算小多少倍。 */
export function oldRule(timeframe: string) {
  const perYear = YEAR_MS / frameMs(timeframe)!
  return { perYear, ratio: Math.sqrt(perYear / 365) }
}

// 当前引擎没有对应的离场参数。设置更新到报告重算完成之间，也不能用旧报告启动。
function hasBacktestRules(run: StrategyRun, current?: BacktestExits) {
  return [run.exits, current].some((rules) => rules && Object.values(rules).some((x) => x != null))
}

/** 还差什么才能启动。顺序就是补的顺序。 */
export type LaunchBlocker =
  /** 引擎里没有图上这个策略。 */
  | { kind: 'strategy' }
  /** 不是 OKX 的 USDT 永续，或行情不是从本机服务的 OKX 来的。 */
  | { kind: 'symbol' }
  | { kind: 'source' }
  /** 引擎没有这个周期。 */
  | { kind: 'timeframe' }
  /** 脚本是旧的，或改过。capital 是图层脚本里写的本金，换新的那版照它；读不出是 null，不给换。 */
  | { kind: 'script'; capital: number | null }
  | { kind: 'hidden' }
  /** 引擎没有止损、止盈、最长持有。 */
  | { kind: 'exits' }
  | { kind: 'failed' }
  | { kind: 'running' }
  | { kind: 'bars'; need: number }

/** 名字像不算数：能不能启动看脚本是不是一字不差，见 checkLaunch。 */
const isTsmom = (run: StrategyRun) => run.origin === 'script' && run.title.startsWith(`${TSMOM.strategyId} · `)

/** 本金从图层的脚本里读：取行情时登的那份报告还没有本金。 */
function capitalOf(script = ''): number | null {
  const parsed = parseScript(script)
  const capital = parsed.ok ? (parsed.definition.strategy?.initial_capital ?? 0) : 0
  return capital > 0 ? capital : null
}

type Launch = { ready: ReturnType<typeof draftOf>; blockers?: undefined } | { ready: null; blockers: LaunchBlocker[] }

const draftOf = (
  run: StrategyRun,
  layer: Layer,
  bar: string,
  instrument: Lot & Pick<Instrument, 'base' | 'quote'>,
) => ({
  strategyId: TSMOM.strategyId,
  checked: TSMOM.checked,
  symbol: run.symbol,
  instrumentId: `${instrument.base}-${instrument.quote}-SWAP.OKX`,
  params: { bar, ...tsmomParams(layer), capital: String(run.initialCapital) },
})

/**
 * 能启动就给出要带过去的，不能就逐条说差什么。instrument 是 OKX 行情目录里的那条，没有是 null。
 * 手续费和滑点只是回测怎么算钱，引擎按真实成交走，不拦。
 */
export function checkLaunch(
  run: StrategyRun,
  chart: Chart,
  instrument: (Lot & Pick<Instrument, 'base' | 'quote'>) | null,
  current?: BacktestExits,
): Launch {
  if (!isTsmom(run)) return { ready: null, blockers: [{ kind: 'strategy' }] }
  const blockers: LaunchBlocker[] = []
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  const bar = engineBar(chart.config.settings)
  if (!isTsmomSymbol(chart.symbol)) blockers.push({ kind: 'symbol' })
  else if (!instrument) blockers.push({ kind: 'source' })
  else if (layer && run.status.kind === 'done') {
    // 行情没到、没取到时不判：报告都没有，先说那一件。
    const capital = capitalOf(layer.script)
    if (layer.ref !== SCRIPT_REF || capital === null || layer.script !== tsmomScript(capital, instrument))
      blockers.push({ kind: 'script', capital })
  }
  if (!bar) blockers.push({ kind: 'timeframe' })
  if (layer?.hidden) blockers.push({ kind: 'hidden' })
  if (hasBacktestRules(run, current)) blockers.push({ kind: 'exits' })
  if (blockers.length || !layer || !bar || !instrument)
    return { ready: null, blockers: blockers.length ? blockers : [{ kind: 'running' }] }

  const { status, times } = run
  const state = reportState(run, chart)
  if (status.kind !== 'done' || state !== 'current' || status.result.equity.length !== times.length)
    return { ready: null, blockers: [{ kind: state === 'updating' || status.kind === 'done' ? 'running' : 'failed' }] }
  const params = tsmomParams(layer)
  const need = Math.max(params.lookback, params.vol_window) + 2
  if (times.length < need) return { ready: null, blockers: [{ kind: 'bars', need }] }
  return { ready: draftOf(run, layer, bar, instrument) }
}
