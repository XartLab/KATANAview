// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, PrimitiveLayer, PrimitiveScope } from '../primitives/primitive'
import { wickWidth } from './candle-geometry'
import { px, type Ctx } from './canvas'
import type { Frame, PaneView } from './frame'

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

/** 可画层画的时候拿到的视图：坐标都相对这一格。 */
export function primitiveScope(ctx: Ctx, frame: Frame, pane: PaneView): PrimitiveScope {
  const { dpr } = frame.layout
  const { time } = frame
  const box = frame.options.legendBox
  // 图例的矩形是相对图表左上角的：换成这一格里的坐标，没碰到这一格就是 null。
  const legend = box && {
    left: box.left - frame.layout.leftWidth,
    top: box.top - pane.top,
    right: box.left + box.width - frame.layout.leftWidth,
    bottom: box.top + box.height - pane.top,
  }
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
    legend: legend && legend.bottom > 0 && legend.top < pane.height ? legend : null,
  }
}

export const onPane = (primitive: ChartPrimitive, pane: PaneView) =>
  primitive.pane === 'all' || (primitive.pane ?? 'main') === pane.id

/** 画这一格、这一层的可画层（画布已平移到窗格并裁剪）。 */
export function drawPrimitives(ctx: Ctx, frame: Frame, pane: PaneView, layer: PrimitiveLayer) {
  if (frame.bars.length === 0 || pane.collapsed) return
  for (const primitive of frame.primitives ?? []) {
    if (!primitive.draw || (primitive.layer ?? 'normal') !== layer || !onPane(primitive, pane)) continue
    ctx.save()
    primitive.draw(primitiveScope(ctx, frame, pane))
    ctx.restore()
  }
}
