// SPDX-License-Identifier: AGPL-3.0-only
import {
  candleRadius,
  candleShape,
  candleWidth,
  insetBody,
  wickWidth,
  type Box,
  type CandleShape,
} from './candle-geometry'
import { candleDetail, drawCandlesLod } from './candles-lod'
import { px, type Ctx } from './canvas'
import { barUp, barWidth, flatTrend, type Frame } from './frame'

// 蜡烛（实心、空心、平均 K、按量变宽）。几何在 candle-geometry.ts。

type Body = CandleShape['body']

/**
 * 蜡烛（实心、空心、平均 K、按量变宽）照 OpenMarket 画：几何见 candle.ts。frame.bars 里空着的那根不画（指标的蜡烛）；
 * paint 给了某根的颜色时那根整根用它。
 * 同色的实体、影线各进一条路径一次填完；实体先画，影线后画（影线伸进实体 1 个 CSS 像素盖住接缝）。
 * 空心与描边：外框填边框色，空心用 evenodd 挖掉里面一圈，描边再在里面填实体色。
 */
export function drawCandles(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number; volume: number },
  hollow: boolean,
  byVolume = false,
  paint?: (index: number) => string | null | undefined,
) {
  const { dpr } = frame.layout
  const colors = frame.options.colors
  const spacing = frame.time.barSpacing
  const detail = candleDetail(spacing)
  if (detail !== 'full') return drawCandlesLod(ctx, frame, extent, detail, hollow, paint)
  const full = barWidth(frame)
  const wick = wickWidth(dpr)
  const radius = candleRadius(spacing, dpr)
  const outer = new Map<string, Body[]>()
  const inner = new Map<string, Body[]>()
  const wicks = new Map<string, Box[]>()
  const add = <T>(layer: Map<string, T[]>, color: string, item: T) => {
    const list = layer.get(color)
    if (list) list.push(item)
    else layer.set(color, [item])
  }
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const flat = flatTrend(frame.options, frame.bars, index)
    const up = hollow && !flat ? bar.close >= bar.open : barUp(frame, index)
    const trendUp = flat ? flat !== 'down' : hollow ? bar.close >= (frame.bars[index - 1]?.close ?? bar.open) : up
    // 一字板拿不到参考价：中性色（不猜涨跌）。
    const neutral = flat === 'neutral' ? colors.prevClose : null
    const width =
      byVolume && extent.volume > 0 ? candleWidth(spacing * Math.sqrt(bar.volume / extent.volume), dpr) : full
    const y = {
      open: frame.price.yOf(bar.open) * dpr,
      high: frame.price.yOf(bar.high) * dpr,
      low: frame.price.yOf(bar.low) * dpr,
      close: frame.price.yOf(bar.close) * dpr,
    }
    const empty = hollow && up
    const shape = candleShape(
      px(frame.time.xOf(index), dpr),
      y,
      width,
      wick,
      radius,
      dpr,
      empty ? wick : undefined,
      flat !== null,
    )
    // paint 给了颜色的那根（指标的蜡烛按自己的配色）：实体、边、影线都用它。
    const own = paint?.(index) ?? null
    for (const box of shape.wicks) add(wicks, own ?? neutral ?? (trendUp ? colors.upWick : colors.downWick), box)
    const fill = own ?? neutral ?? (hollow ? (trendUp ? colors.up : colors.down) : up ? colors.up : colors.down)
    const border =
      own ??
      neutral ??
      (hollow ? (trendUp ? colors.upBorder : colors.downBorder) : up ? colors.upBorder : colors.downBorder)
    // 一字板：整根就是一条实心横条，用涨跌的填充色（3 像素高的横条里没有「描边 + 里面」可分，按描边色画会跟主题的涨跌色对不上）。
    if (flat !== null) {
      add(outer, fill, shape.body)
      continue
    }
    const hole = insetBody(shape.body, wick)
    add(outer, border, shape.body)
    if (hole && empty) add(outer, border, hole)
    else if (hole && border !== fill) add(inner, fill, hole)
  }
  for (const [color, bodies] of outer) fillBodies(ctx, color, bodies, 'evenodd')
  for (const [color, bodies] of inner) fillBodies(ctx, color, bodies, 'nonzero')
  for (const [color, boxes] of wicks) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (const box of boxes) ctx.rect(box.x, box.y, box.width, box.height)
    ctx.fill()
  }
}

/** 一种颜色的实体一次填完：有圆角走 roundRect，没有走 rect。evenodd 让空心实体的内圈挖空（实体之间互不重叠，不影响其他）。 */
function fillBodies(ctx: Ctx, color: string, bodies: Body[], rule: CanvasFillRule) {
  ctx.fillStyle = color
  ctx.beginPath()
  for (const body of bodies) {
    if (body.radius > 0) ctx.roundRect(body.x, body.y, body.width, body.height, body.radius)
    else ctx.rect(body.x, body.y, body.width, body.height)
  }
  ctx.fill(rule)
}
