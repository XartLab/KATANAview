// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { SCRIPT_REF } from '../../analysis/script/definition'
import type { StrategyOptions, StrategyRun } from '../kit/order/strategy-runs'
import type { PanelInstance } from '../kit/types'
import { declared, version } from './tsmom-engine.json'

// 照 k-atana backend/app/strategies/crypto_tsmom/{strategy.py,strategy.toml} 写的分钟研究参数（#3082）。
// 沿用引擎 sign 分支的 sqrt(365) 缩放，切成分钟不改年化因子。
// 要启动哪一版由引擎的策略清单说了算（#3198）。两边规则一致靠 tsmom-engine.json 守：引擎源码逐根算出的仓位，单测拿它对这里的脚本。
export const TSMOM = {
  strategyId: 'crypto_tsmom',
  /** 脚本上次跟引擎哪份代码对过仓位，那时引擎怎么说明自己的规则（scripts/tsmom_engine_golden.py 写的）。启动前拿它跟引擎现在的比。 */
  checked: { version, declared },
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

// 两个对数收益的样本标准差为 |r1 - r2| / sqrt(2)。OKX 目录已将步长和最小量换成基础币。
// 回放撮合只接受进、平，同向调整按净变化量取整，再用平仓、重新进场表达目标仓位。
export function tsmomScript(capital: number, { qtyStep = 0, minQty = 0 }: Lot): string {
  return JSON.stringify({
    title: `${TSMOM.strategyId} · ${capital} USDT`,
    overlay: true,
    outputs: [{ title: 'Target BTC', kind: 'none' }],
    strategy: { initial_capital: capital, qty_type: 'cash', qty_value: capital, signals: ['Long'] },
    source: `let previous: f64 = NaN
let lastReturn: f64 = NaN
let lots: f64 = 0
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const r = Math.log(close / previous)
  const prior = lastReturn
  previous = close
  lastReturn = r
  if (!isFinite(prior) || !isFinite(r) || close <= 0) return
  const vol = Math.abs(r - prior) * Math.sqrt(365.0 / 2.0)
  const maxWeight: f64 = ${TSMOM.params.max_leverage}
  const weight = vol == 0 ? maxWeight : Math.min(${TSMOM.params.vol_target} / vol, maxWeight)
  const target = r > 0 ? weight * ${capital} / close : 0.0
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

export function isMinuteChart(chart: Chart) {
  const { barType = 'time', timeframe } = chart.config.settings
  return chart.symbol === TSMOM.symbol && barType === 'time' && timeframe === 'M1'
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
    times.length < TSMOM.params.vol_window + 2 ||
    !times.some((time, i) => i > 0 && time - times[i - 1]! === 60_000)
  )
    return null
  const layer = chart.config.layers.find((item) => item.id === run.layerId)
  if (!layer || layer.hidden || layer.ref !== SCRIPT_REF || layer.script !== tsmomScript(run.initialCapital, lot))
    return null
  return { ...TSMOM, params: { ...TSMOM.params, capital: String(run.initialCapital) } }
}
