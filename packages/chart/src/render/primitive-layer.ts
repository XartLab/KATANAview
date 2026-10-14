import type { ChartPrimitive, PrimitiveLayer, PrimitiveScope } from '../primitives/primitive'
import { wickWidth } from './candle-geometry'
import { px, type Ctx } from './canvas'
import type { Frame, PaneView } from './frame'

// 可画层的调度：按窗格、按叠放层调各个可画层的 draw，给它们窗格里的视图（PrimitiveScope）。

/** 可画层画的时候拿到的视图：坐标都相对这一格。 */
export function primitiveScope(ctx: Ctx, frame: Frame, pane: PaneView): PrimitiveScope {
  const { dpr } = frame.layout
  const { time } = frame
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
