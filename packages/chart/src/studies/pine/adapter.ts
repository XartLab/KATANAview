// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Bar as PineBar,
  FillConfig,
  FillData,
  HLineConfig,
  IndicatorResult,
  InputConfig,
  MarkerData,
  PlotConfig,
  TimeValue,
} from 'oakscriptjs'
import type { Bar } from '../../model/types'
import {
  emptyOutput,
  SOURCES,
  type Band,
  type Level,
  type LevelBand,
  type MarkShape,
  type Plot,
  type PlotKind,
  type Series,
  type StudyDef,
  type StudyInput,
  type StudyInputs,
  type StudyNote,
  type StudyOutput,
} from '../types'
import { drawingMarks, type Drawings } from '../drawings'

// 把 lightweight-charts-indicators（vendor/，MIT）的指标接到我们的指标注册表：上游一个指标是一个模块
// （metadata、inputConfig、plotConfig、calculate），calculate 吐 oakscriptjs 的 IndicatorResult（按时间的点、填充、水平线、
// plotshape 标记、bgcolor、barcolor、画图对象）。这里把它译成 StudyDef / StudyOutput。画图对象里线、标签、框、折线走
// studies/drawings.ts（跟用户的 Pine 脚本同一处）；表格与线间填充还没有对应的画法，不译。

/** 上游指标模块的样子（vendor/standard/*.ts 与 vendor/candlestick-port 的 PortIndicator）。 */
export type PineModule = {
  metadata: { title: string; shortTitle?: string; overlay: boolean; precision?: number }
  inputConfig: readonly InputConfig[]
  plotConfig: readonly PlotConfig[]
  hlineConfig?: readonly HLineConfig[]
  fillConfig?: readonly FillConfig[]
  plotCandleConfig?: readonly { id: string; title: string }[]
  // 方法写法：各模块的 inputs 是各自的类型，方法参数按双向兼容检查。
  calculate(bars: PineBar[], inputs?: Record<string, unknown>): IndicatorResult
}

const OUR_SOURCES = new Set<string>(SOURCES.map(([id]) => id))
const LIMIT = 1e9

/** 时间框架可选的周期（TradingView 的写法）。比图表周期还短的按图表周期算。 */
const TIMEFRAMES = ['60', '240', 'D', 'W', 'M']

/** 上游的参数表译成我们的：数、开关、价格来源、有选项的字符串、时间框架；颜色、时段、时刻不给改，用上游默认。 */
export function pineInputs(config: readonly InputConfig[]): StudyInput[] {
  const inputs: StudyInput[] = []
  for (const item of config) {
    const label = item.title ?? item.id
    if ((item.type === 'int' || item.type === 'float') && typeof item.defval === 'number')
      inputs.push({
        key: item.id,
        label,
        type: item.type,
        default: item.defval,
        min: item.min ?? -LIMIT,
        max: item.max ?? LIMIT,
        ...(item.step === undefined ? {} : { step: item.step }),
      })
    else if (item.type === 'bool' && typeof item.defval === 'boolean')
      inputs.push({ key: item.id, label, type: 'bool', default: item.defval })
    else if (item.type === 'source' && typeof item.defval === 'string' && OUR_SOURCES.has(item.defval))
      inputs.push({ key: item.id, label, type: 'source', default: item.defval as (typeof SOURCES)[number][0] })
    else if (item.type === 'string' && typeof item.defval === 'string' && item.options && item.options.length > 0)
      inputs.push({
        key: item.id,
        label,
        type: 'enum',
        default: item.defval,
        options: item.options.map((option) => [String(option), String(option)] as const),
      })
    else if (item.type === 'timeframe' && typeof item.defval === 'string' && TIMEFRAMES.includes(item.defval))
      inputs.push({
        key: item.id,
        label,
        type: 'enum',
        default: item.defval,
        options: TIMEFRAMES.map((timeframe) => [timeframe, timeframe] as const),
      })
  }
  return inputs
}

const KIND: Record<NonNullable<PlotConfig['style']>, PlotKind> = {
  line: 'line',
  linebr: 'line',
  area: 'line',
  areabr: 'line',
  stepline: 'step',
  steplinebr: 'step',
  stepline_diamond: 'step',
  histogram: 'histogram',
  columns: 'columns',
  circles: 'circles',
  cross: 'circles',
}

/** Pine 的 color.new(c, transp)：transp 0–100，100 全透明；只改 #rrggbb 的。 */
function withTransp(color: string, transp: number | undefined): string {
  if (transp === undefined || !/^#[0-9a-f]{6}$/i.test(color)) return color
  const alpha = Math.round((1 - Math.min(100, Math.max(0, transp)) / 100) * 255)
  return `${color}${alpha.toString(16).padStart(2, '0')}`
}

/** 全透明（Pine 的 na 颜色）：不画。 */
const invisible = (color: string | undefined) =>
  color === undefined ||
  color === 'transparent' ||
  /^#[0-9a-f]{6}00$/i.test(color) ||
  /^rgba\(.*,\s*0(\.0+)?\s*\)$/i.test(color)

/** 时间 → K 线序号；K 线之后的点（Pine 的 bar_index + k）按最后两根的间隔往后推。 */
function indexer(bars: readonly Bar[]) {
  const map = new Map<number, number>()
  bars.forEach((bar, index) => map.set(bar.time, index))
  const last = bars.length - 1
  const step = last > 0 ? bars[last].time - bars[last - 1].time : 0
  return (time: number): number | null => {
    const found = map.get(time)
    if (found !== undefined) return found
    if (last >= 0 && step > 0 && time > bars[last].time) return last + Math.round((time - bars[last].time) / step)
    return null
  }
}

/** 一条线：按序号排好；画到 K 线之后的部分用 offset 往右挪（一目均衡表的云）。 */
function toPlot(config: PlotConfig, points: readonly TimeValue[], length: number, at: (time: number) => number | null) {
  const placed: { index: number; value: number | null; color: string | undefined }[] = []
  let shift = 0
  for (const point of points) {
    const index = at(Number(point.time))
    if (index === null) continue
    placed.push({ index, value: Number.isFinite(point.value) ? point.value : null, color: point.color })
    shift = Math.max(shift, index - (length - 1))
  }
  const values: Series = new Array(length).fill(null)
  let colors: (string | null)[] | undefined
  for (const { index, value, color } of placed) {
    const k = index - shift
    if (k < 0 || k >= length) continue
    values[k] = value
    if (color !== undefined) {
      colors ??= new Array(length).fill(null)
      colors[k] = color
    }
  }
  // 上游已经按 plot 的 offset 把点放到了挪后的那根上（时间是挪后的），这里不再挪。
  const offset = shift
  const plot: Plot = {
    key: config.id,
    title: config.title,
    kind: KIND[config.style ?? 'line'],
    values,
    color: config.color,
    width: config.lineWidth ?? 1,
    ...(colors ? { colors } : {}),
    ...(offset ? { offset } : {}),
  }
  return plot
}

const MARKER_SHAPE: Record<MarkerData['shape'], MarkShape['shape']> = {
  labelUp: 'label',
  labelDown: 'label',
  triangleUp: 'triangle-up',
  triangleDown: 'triangle-down',
  arrowUp: 'arrow-up',
  arrowDown: 'arrow-down',
  circle: 'circle',
  square: 'square',
  flag: 'square',
  diamond: 'diamond',
  cross: 'cross',
  xcross: 'xcross',
}

function toShape(marker: MarkerData, index: number, bar: Bar | undefined): MarkShape | null {
  if (invisible(marker.color) && !marker.text) return null
  const shape = MARKER_SHAPE[marker.shape]
  const base = { index, shape, color: marker.color, ...(marker.text ? { text: marker.text } : {}) }
  const textColor = marker.textColor ?? (shape === 'label' ? '#ffffff' : undefined)
  const extra = textColor ? { textColor } : {}
  if (marker.position === 'aboveBar' || marker.position === 'top') return { ...base, ...extra, position: 'above' }
  if (marker.position === 'belowBar' || marker.position === 'bottom') return { ...base, ...extra, position: 'below' }
  const price = marker.price ?? bar?.close
  return price === undefined ? null : { ...base, ...extra, position: 'price', price }
}

/** 填充：两边都是水平线的涂成区间，都是线的涂两线之间；逐根变色、渐变的先用第一根有色的颜色。 */
function toFills(
  fills: readonly { plot1: number | string; plot2: number | string; color: string | undefined; transp?: number }[],
  plotIds: readonly string[],
  hlines: ReadonlyMap<string, number>,
) {
  const bands: Band[] = []
  const levelBands: LevelBand[] = []
  const id = (ref: number | string) => (typeof ref === 'number' ? plotIds[ref] : ref)
  for (const fill of fills) {
    const a = id(fill.plot1)
    const b = id(fill.plot2)
    if (a === undefined || b === undefined || fill.color === undefined) continue
    const color = withTransp(fill.color, fill.transp)
    if (invisible(color)) continue
    const from = hlines.get(a)
    const to = hlines.get(b)
    if (from !== undefined && to !== undefined) levelBands.push({ from, to, color })
    else bands.push({ upper: a, lower: b, color })
  }
  return { bands, levelBands }
}

const firstColor = (colors: readonly (string | null)[] | undefined) =>
  colors?.find((color): color is string => color !== null && !invisible(color))

/**
 * 上游的画图对象（按时间定位）→ 按 K 线序号的。副图指标只有 forceOverlay 的能画（我们的标注只画在主图）；
 * 按窗格百分比定位的（xloc / yloc 是 pane）不画。颜色缺省照 oakscriptjs 的注释：线框标签蓝色、标签字白色。
 */
function drawings(
  result: IndicatorResult,
  bars: readonly Bar[],
  overlay: boolean,
  at: (time: number) => number | null,
): Drawings {
  const step = bars.length > 1 ? bars[1].time - bars[0].time : 0
  // 早于第一根的时间按首两根的间隔往前推（序号为负）。
  const x = (time: number) => at(time) ?? (step > 0 && time < bars[0].time ? (time - bars[0].time) / step : NaN)
  const onPrice = (item: { forceOverlay?: boolean; xloc?: string; yloc?: string }) =>
    (overlay || item.forceOverlay === true) && item.xloc !== 'pane' && item.yloc !== 'pane'
  const blue = '#2962ff'
  const polylines = (result.polylines ?? []).filter(onPrice).flatMap((poly) => {
    const points = poly.closed ? [...poly.points, ...poly.points.slice(0, 1)] : poly.points
    return points.slice(1).map((point, index) => ({
      x1: x(points[index].time),
      y1: points[index].price,
      x2: x(point.time),
      y2: point.price,
      color: poly.lineColor ?? blue,
      width: poly.lineWidth ?? 1,
      style: poly.lineStyle,
    }))
  })
  return {
    lines: [
      ...(result.lines ?? []).filter(onPrice).map((line) => ({
        x1: x(line.time1),
        y1: line.price1,
        x2: x(line.time2),
        y2: line.price2,
        color: line.color ?? blue,
        width: line.width ?? 1,
        style: line.style,
        extend: line.extend,
      })),
      ...polylines,
    ].filter((line) => line.width > 0 && !invisible(line.color)),
    labels: (result.labels ?? []).filter(onPrice).map((label) => ({
      x: x(label.time),
      y: label.price,
      yloc: label.yloc === 'pane' ? undefined : label.yloc,
      text: label.text,
      color: label.color ?? blue,
      textColor: label.textColor ?? '#ffffff',
      style: label.style ?? 'label_down',
    })),
    boxes: (result.boxes ?? []).filter(onPrice).map((box) => ({
      left: x(box.time1),
      top: box.price1,
      right: x(box.time2),
      bottom: box.price2,
      ...(invisible(box.bgColor ?? blue) ? {} : { fill: box.bgColor ?? blue }),
      ...(invisible(box.borderColor ?? blue) ? {} : { border: box.borderColor ?? blue }),
      borderWidth: box.borderWidth,
      dashed: box.borderStyle !== undefined && box.borderStyle !== 'solid',
      extend: box.extend,
      text: box.text,
      textColor: box.textColor ?? '#ffffff',
      textAlign: box.textHAlign,
    })),
  }
}

export function pineOutput(module: PineModule, bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  if (bars.length === 0) return emptyOutput()
  let result: IndicatorResult
  try {
    result = module.calculate(bars.slice(), inputs)
  } catch {
    return emptyOutput()
  }
  const length = bars.length
  const at = indexer(bars)

  const plots: Plot[] = []
  const anchors: Plot[] = []
  for (const config of module.plotConfig) {
    const points = result.plots[config.id]
    if (!points) continue
    const plot = toPlot(config, points, length, at)
    // display: none 的线不画、不进图例，只作填充的边。
    if (config.display === 'none' || invisible(config.color)) anchors.push(plot)
    else plots.push(plot)
  }

  // plotcandle：画成蜡烛（成交量 Delta、布林 K 线）。
  for (const config of module.plotCandleConfig ?? []) {
    const candles = result.plotCandles?.[config.id]
    if (!candles) continue
    const series = () => new Array<number | null>(length).fill(null)
    const [open, high, low, close] = [series(), series(), series(), series()]
    const colors: (string | null)[] = new Array(length).fill(null)
    for (const candle of candles) {
      const index = at(candle.time)
      if (index === null || index >= length || !Number.isFinite(candle.close)) continue
      open[index] = candle.open
      high[index] = candle.high
      low[index] = candle.low
      close[index] = candle.close
      colors[index] = candle.color ?? null
    }
    plots.push({
      key: config.id,
      title: config.title,
      kind: 'candles',
      values: close,
      color: '#787b86',
      ohlc: { open, high, low },
      ...(colors.some(Boolean) ? { colors } : {}),
    })
  }

  const levels: Level[] = []
  const hlineValues = new Map<string, number>()
  for (const config of module.hlineConfig ?? []) {
    hlineValues.set(config.id, config.price)
    if (config.display === 'none' || (config.color !== undefined && invisible(config.color))) continue
    levels.push({ value: config.price, color: config.color ?? '#787b86', dashed: config.linestyle !== 'solid' })
  }
  if (!module.hlineConfig)
    for (const hline of result.hlines ?? []) {
      const color = hline.options?.color ?? '#787b86'
      if (hline.options?.title) hlineValues.set(hline.options.title, hline.value)
      if (!invisible(color)) levels.push({ value: hline.value, color, dashed: hline.options?.linestyle !== 'solid' })
    }

  const fills = [
    ...(module.fillConfig ?? []).map((fill) => ({
      plot1: fill.plot1,
      plot2: fill.plot2,
      color: fill.color ?? firstColor(fill.colors) ?? firstColor(fill.gradient?.topColor),
    })),
    ...(result.fills ?? []).map((fill: FillData) => ({
      plot1: fill.plot1,
      plot2: fill.plot2,
      color: fill.options?.color ?? firstColor(fill.colors) ?? firstColor(fill.gradient?.topColor),
      transp: fill.options?.transp,
    })),
  ]
  const { bands, levelBands } = toFills(
    fills,
    module.plotConfig.map((config) => config.id),
    hlineValues,
  )

  const output: StudyOutput = { plots, bands, levels, levelBands }
  // 社区移植件可以带一句读数旁的说明（如周期按图表的算）。
  const { note } = result as { note?: StudyNote }
  if (note) output.notes = new Array(length).fill(note)
  const used = new Set(bands.flatMap((band) => [band.upper, band.lower]))
  const edges = anchors.filter((plot) => used.has(plot.key))
  if (edges.length > 0) output.anchors = edges

  const backgrounds: (string | null)[] = new Array(length).fill(null)
  let painted = false
  for (const item of result.bgColors ?? []) {
    const index = at(item.time)
    if (index === null || index >= length || invisible(item.color)) continue
    backgrounds[index] = item.color
    painted = true
  }
  if (painted) output.backgrounds = backgrounds

  const barColors: (string | null)[] = new Array(length).fill(null)
  let colored = false
  for (const item of result.barColors ?? []) {
    const index = at(item.time)
    if (index === null || index >= length || invisible(item.color)) continue
    barColors[index] = item.color
    colored = true
  }
  // 副图指标的 plotshape 画在它自己那格的线上，我们的形状只画在主图，所以只译叠加指标的（以及 force_overlay 的）。
  const shapes: MarkShape[] = []
  for (const marker of result.markers ?? []) {
    if (!module.metadata.overlay && !marker.forceOverlay) continue
    const index = at(marker.time)
    if (index === null) continue
    const shape = toShape(marker, index, bars[index])
    if (shape) shapes.push(shape)
  }
  const drawn = drawingMarks(drawings(result, bars, module.metadata.overlay, at))
  if (drawn.shapes) shapes.push(...drawn.shapes)
  if (colored || shapes.length > 0 || drawn.segments || drawn.rects)
    output.marks = {
      ...(colored ? { barColors } : {}),
      ...(shapes.length > 0 ? { shapes } : {}),
      ...(drawn.segments ? { segments: drawn.segments } : {}),
      ...(drawn.rects ? { rects: drawn.rects } : {}),
    }
  return output
}

/** 上游一个指标 → 我们注册表里的一个指标。 */
export function pineStudy(id: string, title: string, short: string, module: PineModule): StudyDef {
  const overlay = module.metadata.overlay
  return {
    id,
    title,
    short,
    overlay,
    precision: module.metadata.precision ?? (overlay ? null : 2),
    inputs: pineInputs(module.inputConfig),
    compute: (bars, inputs) => pineOutput(module, bars, inputs),
  }
}
