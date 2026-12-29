// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { computeStudy, needsTrades, studyDef } from './registry'
import type { StudyDef, StudyInputs, StudyOutput } from './types'

// 指标的一条线按根取值，给「指标提醒」用（#1991）：本机服务在自己那份 K 线上算同一个指标，跟图上是同一段代码、同一个数。
// 不是每个指标都能这样看：要逐笔的、随可见范围变的、要品种规则或衍生品数据的服务算不出同一个数；从载入的第一根累加的，
// 起点不同数就不同；先画出来、过几根又改掉的标记，不能拿来报「已收盘的信号」。下面两张表由 watch-series.test.ts 逐个指标跑着对。

/** 为什么不能设提醒：trades 要逐笔；data 要图上才有的数据（可见范围、品种规则、持仓量一类）；start 从载入的第一根累加；repaint 每来一根整条重画。 */
export type WatchBlock = 'trades' | 'data' | 'start' | 'repaint'

const BLOCKED: Readonly<Record<string, WatchBlock>> = {
  adl: 'start',
  amplitude: 'data',
  'funding-rate': 'data',
  'limit-board': 'data',
  'linear-regression': 'repaint',
  liquidations: 'data',
  nvi: 'start',
  obv: 'start',
  'open-interest': 'data',
  // 订单块要等后面几根走完才回头标出来。
  'order-block-finder': 'repaint',
  pvi: 'start',
  pvt: 'start',
  'vsa-wsd': 'data',
}

/** 标记画出来以后还会改的指标（要等右边几根才定）。 */
const LATE_SHAPES = new Set(['auto-trend-detector', 'williams-fractals', 'pivots-high-low', 'rsi-divergence', 'zigzag'])
/** 这条线画在过去：最近几根上还没有值（一目均衡表的迟行线）。 */
const LATE_PLOTS = new Set(['ichimoku.lagging'])
const late = (def: StudyDef, key: string) =>
  key.startsWith('shape:') ? LATE_SHAPES.has(def.id) : LATE_PLOTS.has(`${def.id}.${key}`)

export function watchBlock(def: StudyDef, inputs?: StudyInputs): WatchBlock | null {
  if (needsTrades(def, inputs)) return 'trades'
  if (def.table || def.range || def.clock) return 'data'
  return BLOCKED[def.id] ?? null
}

/** 标记按形状与写的字分种类（均线交叉的上箭头、下箭头各一种）。 */
const shapeKey = (shape: { shape: string; text?: string }) =>
  `shape:${shape.shape}${shape.text ? `:${shape.text}` : ''}`

/** 这份输出里能看的：每条线的键与名字，和出现过的每种标记。 */
export function watchKeys(def: StudyDef, output: StudyOutput): { plots: string[]; shapes: string[] } {
  const usable = (key: string) => !late(def, key)
  return {
    plots: output.plots.map((plot) => plot.key).filter(usable),
    shapes: [...new Set((output.marks?.shapes ?? []).filter((shape) => !shape.drawn).map(shapeKey))].filter(usable),
  }
}

/** 一条线在每一根上的值（跟图例读数同一个意思：平移过的线对着它显示的那根）；标记是有的那几根为 1。没有这条线是 null。 */
export function watchSeries(output: StudyOutput, key: string, length: number): (number | null)[] | null {
  if (key.startsWith('shape:')) {
    const values = Array.from({ length }, (): number | null => null)
    for (const shape of output.marks?.shapes ?? []) if (!shape.drawn && shapeKey(shape) === key) values[shape.index] = 1
    return values
  }
  const plot = output.plots.find((item) => item.key === key)
  if (!plot) return null
  const offset = plot.offset ?? 0
  return Array.from({ length }, (_, index) => {
    const value = plot.values[index - offset]
    return value !== undefined && value !== null && Number.isFinite(value) ? value : null
  })
}

/** 线往左平移了几根（负偏移）：一根上的值要等后面这么多根都收了才定下来。 */
const watchAhead = (output: StudyOutput, key: string): number =>
  Math.max(0, -(output.plots.find((plot) => plot.key === key)?.offset ?? 0))

/** 按参数看这条线往左平移几根：不用拿 K 线，一根就够。 */
export function studyAhead(id: string, inputs: StudyInputs, key: string): number {
  const def = studyDef(id)
  const bar: Bar = { time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }
  return def && watchBlock(def, inputs) === null ? watchAhead(computeStudy(def, [bar], inputs), key) : 0
}

/** 按 K 线算一遍，取这条线；算不了（不能设提醒的指标）或没有这条线是 null。 */
export function computeWatchSeries(
  def: StudyDef,
  bars: readonly Bar[],
  inputs: StudyInputs,
  key: string,
  intervalMs: number | null,
): { values: (number | null)[]; ahead: number } | null {
  if (watchBlock(def, inputs) || late(def, key)) return null
  const output = computeStudy(def, bars, inputs, { tick: 0, visible: null, intervalMs })
  const values = watchSeries(output, key, bars.length)
  return values && { values, ahead: watchAhead(output, key) }
}
