// K 线几何，照 OpenMarket 的图表引擎（2026-10-06 读自其 WebGL K 线着色器与实例数据）：
// 横向对齐物理像素：中心落在像素中心，实体宽取奇数个像素，影线在 2 倍以下的缩放里只有 1 个物理像素，左右边和影线都锐利；
// 纵向不取整：实体上下边落在哪就画在哪，靠抗锯齿柔化，价格跳动时实体平滑伸缩，不再一格一格跳；
// 实体宽过 6 个 CSS 像素才倒圆角，半径为宽度的 10%，最多 6px。
// 坐标全是设备像素，与画法无关：现在 Canvas2D 用它，之后的 WebGL 画法也用它。

export const CANDLE = { ratio: 0.7, gap: 1, roundFrom: 6, radiusRatio: 0.1, maxRadius: 6, wickOverlap: 1 } as const

/** 实体宽的 CSS 像素：间距 × 比例再减 1px，至少 1px。 */
const cssWidth = (spacing: number, ratio: number) => Math.max(1, spacing * ratio - CANDLE.gap)

/** 实体宽（设备像素）。缩放不到 2 倍时取奇数个像素好让影线居中；正好 2 个像素时取 2.25，交给抗锯齿。 */
export function candleWidth(spacing: number, dpr: number, ratio: number = CANDLE.ratio) {
  const width = Math.max(1, Math.round(cssWidth(spacing, ratio) * dpr))
  if (dpr >= 2) return width
  if (width === 2) return 2.25
  return width > 2 && width % 2 === 0 ? width + 1 : width
}

/** 影线粗（设备像素）：1 个 CSS 像素取整；缩放不到 2 倍时取奇数，175% 下就是 1 个物理像素。 */
export function wickWidth(dpr: number) {
  const width = Math.max(1, Math.round(dpr))
  return dpr < 2 && width > 1 && width % 2 === 0 ? width - 1 : width
}

/** 实体圆角半径（设备像素）；实体不够宽时为 0。 */
export function candleRadius(spacing: number, dpr: number, ratio: number = CANDLE.ratio) {
  const width = cssWidth(spacing, ratio)
  return width > CANDLE.roundFrom ? Math.min(CANDLE.radiusRatio * width, CANDLE.maxRadius) * dpr : 0
}

export type Box = { x: number; y: number; width: number; height: number }
export type CandleShape = { body: Box & { radius: number }; wicks: Box[] }

/**
 * 一根 K 线（设备像素）。column：所在像素列（与十字线同一列），y 是开高低收换算后的原值、不取整。
 * 实体至少 1 个 CSS 像素高；影线伸进实体 overlap（默认 1 个 CSS 像素）免得接缝露底，空心实体只伸进边框那么深；
 * 影线两端取整（像素要么画满要么不画，跟 GPU 光栅化一样）。
 */
export function candleShape(column: number, y: { open: number; high: number; low: number; close: number }, width: number, wick: number, radius: number, dpr: number, overlap = CANDLE.wickOverlap * dpr): CandleShape {
  const center = column + 0.5
  const top = Math.min(y.open, y.close)
  const bottom = Math.max(y.open, y.close)
  const height = Math.max(dpr, bottom - top)
  const peak = Math.min(y.high, y.low)
  const trough = Math.max(y.high, y.low)
  const wicks: Box[] = []
  const wickBox = (from: number, to: number) => {
    const start = Math.round(from)
    const end = Math.round(to)
    if (end > start) wicks.push({ x: center - wick / 2, y: start, width: wick, height: end - start })
  }
  wickBox(peak, top + overlap)
  wickBox(bottom - overlap, trough)
  return { body: { x: center - width / 2, y: top, width, height, radius: Math.min(radius, width / 2, height / 2) }, wicks }
}

/** 往里缩 inset 个像素的实体（描边与空心用）；缩没了返回 null。 */
export function insetBody(body: CandleShape['body'], inset: number): CandleShape['body'] | null {
  if (body.width <= 2 * inset + 1 || body.height <= 2 * inset) return null
  return { x: body.x + inset, y: body.y + inset, width: body.width - 2 * inset, height: body.height - 2 * inset, radius: Math.max(0, body.radius - inset) }
}
