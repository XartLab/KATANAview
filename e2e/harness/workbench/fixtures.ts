// SPDX-License-Identifier: AGPL-3.0-only
// 工作台的夹具：都从模拟行情的纯函数算（@katanaview/market/sim，时间固定），只在工作台里用，应用里没有。
import { computeStudy, studyDef, type StudyReadout } from '@katanaview/chart'
import { SIM_EPOCH, SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'
import { COMPARE_REF } from '../../../src/panels/chart/appearance/compare'
import type { Layer } from '../../../src/panels/kit/types'

/** 模拟行情起点后 30 天：够算出 MACD、布林带这类要几十根预热的指标。 */
export const FIXED_NOW = SIM_EPOCH + 30 * 24 * 3600_000

export const MAIN = SIM_INSTRUMENTS[0]
export const OTHER = SIM_INSTRUMENTS[1]

const bars = simBars(MAIN, 'M5', { limit: 400, now: FIXED_NOW })
const otherBars = simBars(OTHER, 'M5', { limit: 1, now: FIXED_NOW })

const lastOf = (series: readonly (number | null)[]) => {
  for (let at = series.length - 1; at >= 0; at--) if (series[at] !== null) return series[at]
  return null
}

/** 照引擎交给图例的读数：每条线在最新一根上的值。 */
function readoutOf(id: string, ref: string): StudyReadout {
  const def = studyDef(ref)
  const output = def ? computeStudy(def, bars) : { plots: [] }
  return {
    id,
    pane: def?.overlay === false ? id : 'main',
    values: output.plots.map((plot) => {
      const value = lastOf(plot.values)
      return { key: plot.key, title: plot.title, color: plot.color, text: value === null ? '—' : value.toFixed(2) }
    }),
    missing: null,
    hud: null,
    note: null,
  }
}

export const LAYERS: Layer[] = [
  { id: 'l-bb', ref: 'bollinger', hidden: false },
  { id: 'l-rsi', ref: 'rsi', hidden: false },
  { id: 'l-macd', ref: 'macd', hidden: true },
  {
    id: 'l-agent',
    ref: 'rsi',
    hidden: false,
    origin: { kind: 'agent', agent: 'cli:claude-code', at: new Date(FIXED_NOW).toISOString() },
    verified: false,
  },
]

export const READOUTS = new Map(LAYERS.map((layer) => [layer.id, readoutOf(layer.id, layer.ref)]))

export const COMPARE: Layer = { id: 'c-sim2', ref: COMPARE_REF, hidden: false, params: { symbol: OTHER.ref } }
export const COMPARE_VALUE = { close: otherBars.at(-1)?.close ?? null, precision: OTHER.precision }
