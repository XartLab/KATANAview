// SPDX-License-Identifier: AGPL-3.0-only
import type { PineCandle, PineMarker, PinePlot, PineTable, PineVisual } from '@katanaview/pine-wasm'
import { drawingMarks, type Drawings, type StudyMarks, type StudyOutput } from '@katanaview/chart'

// Pine 引擎的画面输出 → 图表引擎现有的指标输出（#2151）。跟 packages/chart/src/studies/pine/adapter.ts 同一层的事：
// 那边把搬来的 JS 指标译成 StudyOutput，这里把 wasm 引擎交回的 PineVisual 译成同一种。图表引擎不改，只往它已有的图层里放。
// 颜色：引擎给 `#rrggbbaa`，画布的 fillStyle 认 8 位十六进制，原样用；透明度 0 的（Pine 的 na 颜色 / color.new(c, 100)）不画。

type Plot = StudyOutput['plots'][number]
type Shape = NonNullable<StudyMarks['shapes']>[number]
type GridTable = NonNullable<StudyOutput['tables']>[number]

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
 * - 线、标签、框、折线、线填充跟内置社区指标走同一处（chart 的 drawingMarks）；表格进 output.tables；箭头还没译（见 PineVisual.unrendered）。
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
  const drawn = drawingMarks(drawings(result))
  if (drawn.shapes) shapes.push(...drawn.shapes)
  if (barColors || shapes.length > 0 || drawn.segments || drawn.rects || drawn.polylines || drawn.linefills)
    output.marks = {
      ...(barColors ? { barColors } : {}),
      ...(shapes.length > 0 ? { shapes } : {}),
      ...(drawn.segments ? { segments: drawn.segments } : {}),
      ...(drawn.rects ? { rects: drawn.rects } : {}),
      ...(drawn.polylines ? { polylines: drawn.polylines } : {}),
      ...(drawn.linefills ? { linefills: drawn.linefills } : {}),
    }
  const tables = toTables(result)
  if (tables.length > 0) output.tables = tables
  return output
}

/** 引擎的画图对象 → 两边共用的中间写法。副图脚本只画 force_overlay 的（标注只画在主图）。 */
function drawings(result: PineVisual): Drawings {
  const onPrice = (item: { force_overlay: boolean }) => result.overlay || item.force_overlay
  const visible = (color: string | null) => color !== null && !transparent(color)
  return {
    lines: result.lines.filter((line) => onPrice(line) && line.width > 0 && !transparent(line.color)),
    labels: result.labels.filter(onPrice).map((label) => ({
      x: label.x,
      y: label.y,
      yloc: label.yloc,
      text: label.text,
      color: label.color ?? '#00000000',
      textColor: label.text_color,
      style: label.style,
    })),
    boxes: result.boxes.filter(onPrice).map((box) => ({
      left: box.left,
      top: box.top,
      right: box.right,
      bottom: box.bottom,
      ...(visible(box.fill) ? { fill: box.fill! } : {}),
      ...(visible(box.border) ? { border: box.border! } : {}),
      borderWidth: box.border_width,
      dashed: box.style !== 'solid',
      extend: box.extend,
      ...(box.text ? { text: box.text, textColor: box.text_color, textAlign: box.text_align } : {}),
    })),
    polylines: (result.polylines ?? []).filter(onPrice).flatMap((poly) => {
      const points = poly.points
        .filter(
          (point): point is { x: number; y: number } =>
            point.y !== null && Number.isFinite(point.x) && Number.isFinite(point.y),
        )
        .map((point) => ({ x: point.x, y: point.y }))
      const lineColor = visible(poly.line_color) && poly.width > 0 ? poly.line_color! : undefined
      const fillColor = visible(poly.fill_color) ? poly.fill_color! : undefined
      if (points.length < 2 || (!lineColor && !fillColor)) return []
      return [
        {
          points,
          closed: poly.closed,
          ...(lineColor ? { lineColor } : {}),
          ...(fillColor ? { fillColor } : {}),
          width: poly.width,
          style: poly.style,
          curved: poly.curved,
        },
      ]
    }),
    linefills: (result.linefills ?? [])
      .filter((fill) => onPrice(fill) && !transparent(fill.color))
      .flatMap((fill) => {
        const { line1, line2 } = fill
        if (line1.y1 === null || line1.y2 === null || line2.y1 === null || line2.y2 === null) return []
        return [
          {
            line1: { x1: line1.x1, y1: line1.y1, x2: line1.x2, y2: line1.y2, extend: line1.extend },
            line2: { x1: line2.x1, y1: line2.y1, x2: line2.x2, y2: line2.y2, extend: line2.extend },
            color: fill.color,
          },
        ]
      }),
  }
}

function toTable(table: PineTable): GridTable {
  const visible = (color: string | null) => color !== null && !transparent(color)
  return {
    id: table.id,
    position: table.position,
    columns: table.columns,
    rows: table.rows,
    ...(visible(table.bgcolor) ? { backgroundColor: table.bgcolor! } : {}),
    ...(visible(table.border_color) ? { borderColor: table.border_color! } : {}),
    borderWidth: table.border_width,
    ...(visible(table.frame_color) ? { frameColor: table.frame_color! } : {}),
    frameWidth: table.frame_width,
    ...(table.force_overlay ? { forceOverlay: true } : {}),
    cells: table.cells.map((cell) => ({
      column: cell.column,
      row: cell.row,
      text: cell.text,
      textColor: cell.text_color,
      ...(visible(cell.bgcolor) ? { backgroundColor: cell.bgcolor! } : {}),
      textSize: cell.text_size,
      columnSpan: cell.colspan,
      rowSpan: cell.rowspan,
      textHAlign: cell.halign === 'left' || cell.halign === 'right' ? cell.halign : 'center',
      textVAlign: cell.valign === 'top' || cell.valign === 'bottom' ? cell.valign : 'center',
      ...(cell.width !== null && Number.isFinite(cell.width) && cell.width > 0 ? { width: cell.width } : {}),
      ...(cell.height !== null && Number.isFinite(cell.height) && cell.height > 0 ? { height: cell.height } : {}),
      ...(cell.tooltip ? { tooltip: cell.tooltip } : {}),
    })),
  }
}

function toTables(result: PineVisual): GridTable[] {
  return (result.tables ?? []).filter((table) => table.columns > 0 && table.rows > 0).map(toTable)
}
