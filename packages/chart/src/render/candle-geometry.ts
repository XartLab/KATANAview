// SPDX-License-Identifier: AGPL-3.0-only
// K 线几何，照 OpenMarket 的图表引擎（2026-10-06 读自其 WebGL K 线着色器与实例数据），影线粗细按用户反馈加粗：
// 横向对齐物理像素：影线 1 个 CSS 像素取整（175% 下 2 个物理像素），实体宽的奇偶跟影线一致（照 lightweight-charts），
// 影线正好居中、左右边都落在整像素上，锐利；
// 纵向不取整：实体上下边落在哪就画在哪，靠抗锯齿柔化，价格跳动时实体平滑伸缩，不再一格一格跳；
// 实体宽过 6 个 CSS 像素才倒圆角，半径为宽度的 10%，最多 6px。
// 坐标全是设备像素，与画法无关：现在 Canvas2D 用它，之后的 WebGL 画法也用它。调外观改 CANDLE 即可。

export const CANDLE = {
  ratio: 0.7,
  gap: 1,
  wick: 1,
  roundFrom: 6,
  radiusRatio: 0.1,
  maxRadius: 6,
  wickOverlap: 1,
  /** 每根的间距（CSS 像素）窄于它时只画影线；窄于 columnsBelow 时按像素列合并（见 candles-lod.ts）。 */
  wicksBelow: 3,
  columnsBelow: 1,
} as const

/** 实体宽的 CSS 像素：间距 × 比例再减 1px，至少 1px。 */
const cssWidth = (spacing: number, ratio: number) => Math.max(1, spacing * ratio - CANDLE.gap)

/** 影线粗（设备像素）：CANDLE.wick 个 CSS 像素取整，至少 1 个物理像素。 */
export function wickWidth(dpr: number) {
  return Math.max(1, Math.round(CANDLE.wick * dpr))
}

/** 实体宽（设备像素），至少与影线一样宽；奇偶跟影线不一致时加 1，好让影线正好居中。 */
export function candleWidth(spacing: number, dpr: number, ratio: number = CANDLE.ratio) {
  const wick = wickWidth(dpr)
  const width = Math.max(wick, Math.round(cssWidth(spacing, ratio) * dpr))
  return (width - wick) % 2 === 0 ? width : width + 1
}

/** 实体圆角半径（设备像素）；实体不够宽时为 0。 */
export function candleRadius(spacing: number, dpr: number, ratio: number = CANDLE.ratio) {
  const width = cssWidth(spacing, ratio)
  return width > CANDLE.roundFrom ? Math.min(CANDLE.radiusRatio * width, CANDLE.maxRadius) * dpr : 0
}

export type Box = { x: number; y: number; width: number; height: number }
export type CandleShape = { body: Box & { radius: number }; wicks: Box[] }

/** 一字板横条的高（设备像素）：至少 3 个 CSS 像素，取整。K 线与简化画法共用。 */
export const flatBarHeight = (dpr: number) => Math.ceil(3 * dpr)

/**
 * 一根 K 线（设备像素）。column：所在像素列（与十字线同一列），影线奇数像素时中线在这一列的中心，偶数时在它左边的缝上；
 * y 是开高低收换算后的原值、不取整。
 * 实体至少 1 个 CSS 像素高（一字见 flatBarHeight）；影线伸进实体 overlap（默认 1 个 CSS 像素）免得接缝露底，空心实体只伸进边框那么深；
 * 影线两端取整（像素要么画满要么不画，跟 GPU 光栅化一样）。
 */
export function candleShape(
  column: number,
  y: { open: number; high: number; low: number; close: number },
  width: number,
  wick: number,
  radius: number,
  dpr: number,
  overlap = CANDLE.wickOverlap * dpr,
  /** A 股一字板（options.limitBoard 开着、这一根一字）：画成横条；别的市场的一字照老样子。 */
  flatBoard = false,
): CandleShape {
  const center = wick % 2 === 1 ? column + 0.5 : column
  // 一字（开高低收同价，A 股涨停、跌停封死）：画成至少 3 个 CSS 像素高、上下边落在整像素上的横条，不带影线；
  // 不取整的话 1 个 CSS 像素的细线抗锯齿后只剩一道淡痕，跟现价线叠在一起就看不见了。
  if (flatBoard && y.open === y.close && y.high === y.low && y.high === y.open) {
    const flatHeight = flatBarHeight(dpr)
    const flatTop = Math.round(y.open - flatHeight / 2)
    return {
      body: {
        x: center - width / 2,
        y: flatTop,
        width,
        height: flatHeight,
        radius: Math.min(radius, width / 2, flatHeight / 2),
      },
      wicks: [],
    }
  }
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
  return {
    body: { x: center - width / 2, y: top, width, height, radius: Math.min(radius, width / 2, height / 2) },
    wicks,
  }
}

/** 往里缩 inset 个像素的实体（描边与空心用）；缩没了返回 null。 */
export function insetBody(body: CandleShape['body'], inset: number): CandleShape['body'] | null {
  if (body.width <= 2 * inset + 1 || body.height <= 2 * inset) return null
  return {
    x: body.x + inset,
    y: body.y + inset,
    width: body.width - 2 * inset,
    height: body.height - 2 * inset,
    radius: Math.max(0, body.radius - inset),
  }
}
