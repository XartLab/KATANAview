// SPDX-License-Identifier: AGPL-3.0-only
import { px, type Ctx } from './canvas'
import { panesOf, type Frame } from './frame'

// 品种水印（照 TradingView 的 Watermark，2026-10-10 读自其帮助页与图表库文档：默认写品种与周期，居中，颜色与透明度可设）。
// 画在主层最底下（背景之上、网格与 K 线之下），写在主图那一格的正中；文字由宿主给（options.watermark），引擎不知道品种。

/**
 * 字号 48px（CSS 像素，Claude 定：TradingView 没给数字）；字太长放不下时缩小，写到绘图区宽的 80% 为止，也不高过主图那一格的 40%，
 * 最小 12px。字重 600，字体族跟坐标轴一样（options.font）。
 */
export const WATERMARK = { size: 48, minSize: 12, weight: 600, fitWidth: 0.8, fitHeight: 0.4 }

export function drawWatermark(ctx: Ctx, frame: Frame) {
  const text = frame.options.watermark
  if (!text) return
  const { layout, options } = frame
  const { dpr } = layout
  const main = panesOf(frame)[0]
  if (!main || layout.paneWidth <= 0 || main.height <= 0) return
  const family = options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
  const font = (size: number) => `${WATERMARK.weight} ${size * dpr}px ${family}`
  ctx.save()
  // 先按 48px 量宽，再按比例缩到放得下。
  ctx.font = font(WATERMARK.size)
  const natural = ctx.measureText(text).width / dpr
  const fit = natural > 0 ? (WATERMARK.size * layout.paneWidth * WATERMARK.fitWidth) / natural : WATERMARK.size
  const size = Math.max(WATERMARK.minSize, Math.min(WATERMARK.size, fit, main.height * WATERMARK.fitHeight))
  ctx.font = font(size)
  ctx.fillStyle = options.colors.watermark
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, px(layout.leftWidth + layout.paneWidth / 2, dpr), px(main.top + main.height / 2, dpr))
  ctx.restore()
}
