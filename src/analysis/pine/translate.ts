// SPDX-License-Identifier: AGPL-3.0-only
import type {
  PineCandle,
  PineLabel,
  PineMarker,
  PinePlot,
  PineTable,
  PineTableCell,
  PineVisual,
} from '@katanaview/pine-wasm'
import type {
  StudyGridTable,
  StudyGridTableCell,
  StudyGridTablePosition,
  StudyLabel,
  StudyLabelStyle,
  StudyMarks,
  StudyOutput,
} from '@katanaview/chart'

// Pine 引擎的画面输出 → 图表引擎现有的指标输出（#2151）。跟 packages/chart/src/studies/pine/adapter.ts 同一层的事：
// 那边把搬来的 JS 指标译成 StudyOutput，这里把 wasm 引擎交回的 PineVisual 译成同一种。图表引擎不改，只往它已有的图层里放。
// 颜色：引擎给 `#rrggbbaa`，画布的 fillStyle 认 8 位十六进制，原样用；透明度 0 的（Pine 的 na 颜色 / color.new(c, 100)）不画。

type Plot = StudyOutput['plots'][number]
type Shape = NonNullable<StudyMarks['shapes']>[number]

const PLOT_KIND: Record<PinePlot['style'], Plot['kind']> = {
  line: 'line',
  stepline: 'step',
  stepline_diamond: 'step',
  histogram: 'histogram',
  columns: 'columns',
  area: 'line',
  circles: 'circles',
  cross: 'circles',
}

const SHAPE: Record<string, Shape['shape']> = {
  'shape.xcross': 'xcross',
  'shape.cross': 'cross',
  'shape.circle': 'circle',
  'shape.triangleup': 'triangle-up',
  'shape.triangledown': 'triangle-down',
  'shape.flag': 'square',
  'shape.arrowup': 'arrow-up',
  'shape.arrowdown': 'arrow-down',
  'shape.labelup': 'label',
  'shape.labeldown': 'label',
  'shape.square': 'square',
  'shape.diamond': 'diamond',
}

/** 完全透明：Pine 里 na 颜色与 color.new(c, 100)。 */
export const transparent = (color: string | null | undefined): boolean =>
  color === null || color === undefined || /^#[0-9a-f]{6}00$/i.test(color)

/** 把一条按根的序列摆到 length 根：引擎算的是上一次那段 K 线，现在多了（新 K 线）补 null，少了（极少）截掉。 */
const fit = <T>(values: readonly T[], length: number): (T | null)[] =>
  Array.from({ length }, (_, index) => (index < values.length ? values[index] : null))

function toPlot(plot: PinePlot, length: number, index: number): Plot {
  const values = fit(plot.values, length)
  const colors = fit(plot.colors, length)
  // 这根的颜色全透明（Pine 里按条件设 na）就当这一根没有值，不画。
  colors.forEach((color, bar) => {
    if (color !== null && transparent(color)) values[bar] = null
  })
  const varied = colors.some((color) => color !== null && color !== plot.color)
  return {
    key: `p${plot.id}`,
    title: plot.title ?? `Plot ${index + 1}`,
    kind: PLOT_KIND[plot.style],
    values,
    color: plot.color,
    width: plot.line_width,
    ...(varied ? { colors: colors.map((color) => (color !== null && transparent(color) ? null : color)) } : {}),
    ...(plot.offset === 0 ? {} : { offset: plot.offset }),
    ...(plot.force_overlay ? { forceOverlay: true } : {}),
  }
}

function toCandles(candle: PineCandle, length: number, index: number): Plot | null {
  const series = () => new Array<number | null>(length).fill(null)
  const [open, high, low, close] = [series(), series(), series(), series()]
  const colors: (string | null)[] = new Array(length).fill(null)
  candle.bars.slice(0, length).forEach((bar, at) => {
    if (!bar) return
    ;[open[at], high[at], low[at], close[at]] = bar
    colors[at] = bar[4]
  })
  return {
    key: `c${candle.id}`,
    title: candle.title ?? `Candles ${index + 1}`,
    kind: candle.bar_style ? 'bars' : 'candles',
    values: close,
    color: '#787b86',
    ohlc: { open, high, low },
    ...(colors.some(Boolean) ? { colors } : {}),
    ...(candle.force_overlay ? { forceOverlay: true } : {}),
  }
}

function toShapes(marker: PineMarker, length: number): Shape[] {
  const shape = SHAPE[marker.shape] ?? 'circle'
  const shapes: Shape[] = []
  for (const point of marker.points) {
    if (point.bar >= length) continue
    const color = point.color ?? '#787b86'
    if (transparent(color) && !point.text) continue
    const text = point.text ?? undefined
    const base = {
      index: point.bar,
      // plotchar 只画字符：用带文字的标签形状承载。
      shape: marker.character ? ('label' as const) : shape,
      color,
      ...(text ? { text } : {}),
      ...(point.text_color && !transparent(point.text_color) ? { textColor: point.text_color } : {}),
    }
    if (marker.location === 'abovebar' || marker.location === 'top') shapes.push({ ...base, position: 'above' })
    else if (marker.location === 'belowbar' || marker.location === 'bottom') shapes.push({ ...base, position: 'below' })
    else if (point.price !== null) shapes.push({ ...base, position: 'price', price: point.price })
  }
  return shapes
}

/** 按根涂色（背景、K 线）：几条一起时后一条盖前一条，没有色或全透明的根不盖。 */
function paint(series: readonly { colors: readonly (string | null)[] }[], length: number): (string | null)[] | null {
  const out: (string | null)[] = new Array(length).fill(null)
  let painted = false
  for (const item of series)
    item.colors.slice(0, length).forEach((color, bar) => {
      if (color === null || transparent(color)) return
      out[bar] = color
      painted = true
    })
  return painted ? out : null
}

/**
 * 译一份引擎输出。length 是图上现在的 K 线根数（引擎算的那一段可能少一两根：新来的 K 线还没算进去）。
 * 取舍（#2151）：
 * - 填充只有一种颜色：逐根变色的取最后一根有色的那个；渐变填充不画。
 * - 副图里的标记（plotshape）只画叠加指标的与 force_overlay 的，因为我们的形状只画在主图（同 JS 内置指标的做法）。
 * - 线、框、箭头、折线、线填充还没译（引擎交回的是个数，见 PineVisual.unrendered）；标签与表格已译。
 */
export function toStudyOutput(result: PineVisual, length: number): StudyOutput {
  const plots: Plot[] = []
  const anchors: Plot[] = []
  result.plots.forEach((plot, index) => {
    const translated = toPlot(plot, length, index)
    // display.none 或全透明的线不画，只作填充的边。
    if (!plot.shown || transparent(plot.color)) anchors.push(translated)
    else plots.push(translated)
  })
  result.candles.forEach((candle, index) => {
    if (!candle.shown) return
    const translated = toCandles(candle, length, index)
    if (translated) plots.push(translated)
  })

  const levels: StudyOutput['levels'] = []
  for (const line of result.hlines)
    if (line.value !== null && !transparent(line.color))
      levels.push({ value: line.value, color: line.color, ...(line.style === 'solid' ? {} : { dashed: true }) })

  const bands: StudyOutput['bands'] = []
  const keys = new Set([...plots, ...anchors].map((plot) => plot.key))
  for (const fill of result.fills) {
    const color = [...fill.colors].reverse().find((item) => item !== null && !transparent(item))
    const [upper, lower] = [`p${fill.plot_a}`, `p${fill.plot_b}`]
    if (color && keys.has(upper) && keys.has(lower)) bands.push({ upper, lower, color })
  }

  const output: StudyOutput = { plots, bands, levels, levelBands: [] }
  const used = new Set(bands.flatMap((band) => [band.upper, band.lower]))
  const edges = anchors.filter((plot) => used.has(plot.key))
  if (edges.length > 0) output.anchors = edges

  const backgrounds = paint(result.backgrounds, length)
  if (backgrounds) output.backgrounds = backgrounds

  const barColors = paint(result.bar_colors, length)
  const shapes = result.overlay
    ? result.markers.filter((marker) => marker.shown).flatMap((marker) => toShapes(marker, length))
    : result.markers
        .filter((marker) => marker.shown && marker.force_overlay)
        .flatMap((marker) => toShapes(marker, length))
  if (barColors || shapes.length > 0)
    output.marks = { ...(barColors ? { barColors } : {}), ...(shapes.length > 0 ? { shapes } : {}) }

  const labels = (result.labels ?? []).flatMap((item) => toLabel(item))
  if (labels.length > 0) output.labels = labels

  const tables = (result.tables ?? []).flatMap((item) => toTable(item))
  if (tables.length > 0) output.tables = tables

  return output
}

const LABEL_STYLES = new Set<StudyLabelStyle>([
  'none',
  'label_down',
  'label_up',
  'label_left',
  'label_right',
  'label_center',
  'label_lower_left',
  'label_lower_right',
  'label_upper_left',
  'label_upper_right',
  'circle',
  'square',
  'diamond',
  'cross',
  'xcross',
  'flag',
  'triangleup',
  'triangledown',
  'arrowup',
  'arrowdown',
  'text_outline',
])

const TABLE_POSITIONS = new Set<StudyGridTablePosition>([
  'top_left',
  'top_center',
  'top_right',
  'middle_left',
  'middle_center',
  'middle_right',
  'bottom_left',
  'bottom_center',
  'bottom_right',
])

function toLabelStyle(raw: string): StudyLabelStyle {
  const short = raw.startsWith('label.style_') ? raw.slice('label.style_'.length) : raw
  return LABEL_STYLES.has(short as StudyLabelStyle) ? (short as StudyLabelStyle) : 'label_down'
}

function toHAlign(raw: string): 'left' | 'center' | 'right' {
  return raw === 'left' || raw === 'right' ? raw : 'center'
}

function toVAlign(raw: string): 'top' | 'center' | 'bottom' {
  return raw === 'top' || raw === 'bottom' ? raw : 'center'
}

function toLabel(item: PineLabel): StudyLabel[] {
  if (item.yloc === 'price' && (item.y === null || !Number.isFinite(item.y))) return []
  return [
    {
      id: `l${item.id}`,
      index: item.x,
      ...(item.y === null ? {} : { y: item.y }),
      yloc: item.yloc,
      text: item.text,
      color: transparent(item.color) ? null : item.color,
      textColor: item.text_color,
      style: toLabelStyle(item.style),
      size: item.size,
      textAlign: toHAlign(item.text_align),
      ...(item.tooltip ? { tooltip: item.tooltip } : {}),
      ...(item.force_overlay ? { forceOverlay: true } : {}),
    },
  ]
}

function toTablePosition(raw: string): StudyGridTablePosition {
  const short = raw.startsWith('position.') ? raw.slice('position.'.length) : raw
  return TABLE_POSITIONS.has(short as StudyGridTablePosition) ? (short as StudyGridTablePosition) : 'top_right'
}

function toTableCell(cell: PineTableCell): StudyGridTableCell {
  return {
    column: cell.column,
    row: cell.row,
    text: cell.text,
    textColor: cell.text_color,
    backgroundColor: transparent(cell.background_color) ? null : cell.background_color,
    textSize: cell.text_size,
    ...(cell.column_span > 1 ? { columnSpan: cell.column_span } : {}),
    ...(cell.row_span > 1 ? { rowSpan: cell.row_span } : {}),
    textHAlign: toHAlign(cell.text_horizontal_align),
    textVAlign: toVAlign(cell.text_vertical_align),
    ...(cell.width && cell.width > 0 ? { width: cell.width } : {}),
    ...(cell.height && cell.height > 0 ? { height: cell.height } : {}),
    ...(cell.tooltip ? { tooltip: cell.tooltip } : {}),
  }
}

function toTable(item: PineTable): StudyGridTable[] {
  if (item.columns <= 0 || item.rows <= 0) return []
  return [
    {
      id: `t${item.id}`,
      position: toTablePosition(item.position),
      columns: item.columns,
      rows: item.rows,
      backgroundColor: transparent(item.background_color) ? null : item.background_color,
      borderColor: transparent(item.border_color) ? null : item.border_color,
      ...(item.border_width > 0 ? { borderWidth: item.border_width } : {}),
      frameColor: transparent(item.frame_color) ? null : item.frame_color,
      ...(item.frame_width > 0 ? { frameWidth: item.frame_width } : {}),
      cells: item.cells.map(toTableCell),
      ...(item.force_overlay ? { forceOverlay: true } : {}),
    },
  ]
}
