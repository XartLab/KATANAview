// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, PrimitiveLayer, PrimitiveScope, StudyShapeBox } from '../primitives/primitive'
import type { LegendBox } from '../model/types'
import { wickWidth } from './candle-geometry'
import { px, type Ctx } from './canvas'
import { scoped, visibleExtent, type Frame, type PaneView } from './frame'
import { localText } from '../studies/study-labels'
import { bubbleBoxes, lineBoxes, shapeBoxes } from './study-marks'
import { studyTableBoxes } from './study-tables'

// 可画层的调度：按窗格、按叠放层调各个可画层的 draw，给它们窗格里的视图（PrimitiveScope）。

/** 主图叠加指标在第 index 根的价格值（画成线、阶梯、圆点的）；plot.offset 平移后对到这一根。 */
function overlayValues(pane: PaneView, index: number): number[] {
  const out: number[] = []
  if (!pane.main) return out
  for (const study of pane.studies) {
    if (!study.visible) continue
    for (const plot of study.output.plots) {
      if (plot.kind !== 'line' && plot.kind !== 'step' && plot.kind !== 'circles') continue
      const value = plot.values[index - (plot.offset ?? 0)]
      if (value != null && Number.isFinite(value)) out.push(value)
    }
  }
  return out
}

/** 主图上可见指标的可见形状标注的外框（只含给了 id 的）；指标的标注不管指标在哪一格都画在主图上。 */
function studyShapes(ctx: Ctx, frame: Frame, pane: PaneView): StudyShapeBox[] {
  if (!pane.main) return []
  const owners = (frame.panes ?? [pane])
    .flatMap((one) => one.studies)
    .filter((study) => study.visible && study.output.marks)
    .map((study) => ({ owner: study.id, marks: study.output.marks! }))
  const out: StudyShapeBox[] = []
  // 水平线（MarkLine.id）先放进去：命中从后往前找，同一处形状标注排在线的后面、先命中。命中带一样走 scope.studyShapes；index 取线的起点（夹在已有的柱里），value 是线的价。
  for (const { owner, line, box } of lineBoxes(scoped(frame, pane), owners, visibleExtent(frame), pane.height))
    out.push({
      id: `${owner}:${line.id}`,
      index: Math.min(Math.max(line.from, 0), frame.bars.length - 1),
      box,
      value: line.price,
      ...(line.tooltip === undefined ? {} : { tooltip: line.tooltip }),
    })
  // 气泡的说明只在悬停的那一个要用时才换成当前语言：一屏可能有几百个，每帧都翻一遍会拖慢拖动。
  const { labels } = frame.options.localization
  for (const { owner, bubble, box } of bubbleBoxes(scoped(frame, pane), owners, visibleExtent(frame)))
    out.push({
      id: `${owner}:${bubble.id}`,
      index: bubble.index,
      box,
      value: bubble.price,
      get tooltip() {
        return bubble.tooltip?.map((line) => localText(labels, line)).join('\n')
      },
    })
  // 量字要换字体：别把调用方（可画层）正在用的字体带走。
  ctx.save()
  const placed = shapeBoxes(ctx, scoped(frame, pane), owners, visibleExtent(frame))
  ctx.restore()
  for (const { owner, shape, box } of placed) {
    if (shape.id === undefined) continue
    out.push({
      id: `${owner}:${shape.id}`,
      index: shape.index,
      box,
      ...(shape.tooltip === undefined ? {} : { tooltip: shape.tooltip }),
      ...(shape.value === undefined ? {} : { value: shape.value }),
    })
  }
  for (const item of studyTableBoxes(ctx, scoped(frame, pane), pane)) out.push(item)
  return out
}

/** 可画层画的时候拿到的视图：坐标都相对这一格。 */
export function primitiveScope(ctx: Ctx, frame: Frame, pane: PaneView): PrimitiveScope {
  const { dpr } = frame.layout
  const { time } = frame
  const box = frame.options.legendBox
  // 图例的矩形是相对图表左上角的：换成这一格里的坐标，没碰到这一格就是 null。
  const local = (rect: LegendBox) => ({
    left: rect.left - frame.layout.leftWidth,
    top: rect.top - pane.top,
    right: rect.left + rect.width - frame.layout.leftWidth,
    bottom: rect.top + rect.height - pane.top,
  })
  const onThisPane = (rect: { top: number; bottom: number }) => rect.bottom > 0 && rect.top < pane.height
  const legend = box && local(box)
  return {
    ctx,
    dpr,
    width: frame.layout.paneWidth,
    height: pane.height,
    bars: frame.bars,
    visible: time.visibleRange(),
    barSpacing: time.barSpacing,
    options: frame.options,
    precision: frame.precision,
    now: frame.clock ?? frame.now,
    x: (logical) => time.xOf(logical),
    y: (price) => pane.price.yOf(price),
    logicalAt: (x) => time.indexAt(x),
    priceAt: (y) => pane.price.priceAt(y),
    column: (index) => px(time.xOf(index), dpr) + (wickWidth(dpr) % 2) / 2,
    format: pane.format,
    overlayValues: (index) => overlayValues(pane, index),
    legend: legend && onThisPane(legend) ? legend : null,
    covers: (frame.covers ?? []).map(local).filter(onThisPane),
    studyShapes: () => studyShapes(ctx, frame, pane),
  }
}

export const onPane = (primitive: ChartPrimitive, pane: PaneView) =>
  primitive.pane === 'all' || (primitive.pane ?? 'main') === pane.id

/** 画这一格、这一层的可画层（画布已平移到窗格并裁剪）。 */
export function drawPrimitives(ctx: Ctx, frame: Frame, pane: PaneView, layer: PrimitiveLayer) {
  if (frame.bars.length === 0 || pane.collapsed) return
  let scope: PrimitiveScope | undefined
  for (const primitive of frame.primitives ?? []) {
    if (!primitive.draw || (primitive.layer ?? 'normal') !== layer || !onPane(primitive, pane)) continue
    ctx.save()
    scope ??= primitiveScope(ctx, frame, pane)
    primitive.draw(scope)
    ctx.restore()
  }
}
