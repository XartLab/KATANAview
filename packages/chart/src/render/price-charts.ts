// SPDX-License-Identifier: AGPL-3.0-only
import { wickWidth } from './candle-geometry'
import { px, type Ctx } from './canvas'
import { barLeft, barWidth, type Frame } from './frame'

// 价格型柱（Line break、Kagi、Point & figure，#212）的画法。数据由 data/trade-bars.ts 建好：每根柱就是一块、一条线、一列，
// 这里只管把它们画成 TradingView 里那个样子。画法的来源（只参考行为，不抄代码）：
// - Line break：一块一块的方块，上涨线涨色、下跌线跌色，一块紧挨一块（TradingView Introduction to line break charts，
//   2026-10-15 读：「a series of up and down bars called lines」；上涨 / 下跌线各有颜色与轮廓）。
// - Kagi：竖线沿价格画，方向换时画一条水平线接到下一条竖线；粗（阳 Yang）细（阴 Yin）按经典 Kagi 的规则：往上超过前一个肩变粗、
//   往下跌破前一个腰变细，从突破的价位起换，颜色跟阴阳（阳涨色、阴跌色），按主会话 2026-10-15 的指示。TradingView Learn to use Kagi charts
//   （2026-10-15 读）只写了「Yang lines form during an uptrend、Yin lines form during a downtrend」、肩（up 换 down 处的水平线）与腰的定义
//   和「green for up and red for down」，没写粗细怎么定（待核对：TradingView 实图的粗细与颜色是按阴阳还是按方向）。
// - Point & figure：X 列涨、O 列跌，一格一个字母（TradingView Learn using point and figure charts：
//   「Columns of Xs show rising prices and columns of Os show falling prices」；Up / Down bars 各有颜色）。

type Extent = { from: number; to: number }

/** Kagi 竖线的粗细（CSS 像素）：阳线（Yang）粗、阴线（Yin）细。 */
export const KAGI_WIDTH = { yang: 3, yin: 1 } as const

/** 字母的格子比这再小就画不出 X / O 了，改成一条竖线。 */
const MIN_GLYPH = 3

/** Line break：方块。实体从开价到收价、不带影线，宽度占满柱距（只留 1 个 CSS 像素的缝），有边框色时描边。 */
export function drawLineBreak(ctx: Ctx, frame: Frame, extent: Extent) {
  const { dpr } = frame.layout
  const { colors } = frame.options
  const width = barWidth(frame, 1)
  const line = wickWidth(dpr)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const up = bar.close >= bar.open
    const top = frame.price.yOf(Math.max(bar.open, bar.close)) * dpr
    const bottom = frame.price.yOf(Math.min(bar.open, bar.close)) * dpr
    const height = Math.max(dpr, bottom - top)
    const x = barLeft(frame, index, width)
    const border = up ? colors.upBorder : colors.downBorder
    const fill = up ? colors.up : colors.down
    ctx.fillStyle = border
    ctx.fillRect(x, top, width, height)
    if (border !== fill && width > 2 * line && height > 2 * line) {
      ctx.fillStyle = fill
      ctx.fillRect(x + line, top + line, width - 2 * line, height - 2 * line)
    }
  }
}

/**
 * Kagi：竖线 + 换方向处的水平线。粗细与颜色按阴阳（bar.yang）分，不按方向：阳线粗、涨色，阴线细、跌色；一条线中途突破前肩 / 前腰时
 * 在 bar.turn 那个价位上换粗细，起点那一段是末端的另一种。水平线用这条线起点那一段的阴阳，只在这条线真的接着上一条线时画
 * （每个 UTC 日开头断开，隔天的两条不连）。
 */
export function drawKagi(ctx: Ctx, frame: Frame, extent: Extent) {
  const { dpr } = frame.layout
  const { colors } = frame.options
  const widthOf = (yang: boolean) => Math.max(1, Math.round((yang ? KAGI_WIDTH.yang : KAGI_WIDTH.yin) * dpr))
  for (let index = Math.max(0, extent.from - 1); index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const yang = bar.yang ?? bar.close >= bar.open
    const first = bar.turn === undefined ? yang : !yang
    const xc = px(frame.time.xOf(index), dpr)
    const yOpen = frame.price.yOf(bar.open) * dpr
    const yClose = frame.price.yOf(bar.close) * dpr
    const yTurn = bar.turn === undefined ? yClose : frame.price.yOf(bar.turn) * dpr
    const segment = (from: number, to: number, thick: boolean) => {
      const width = widthOf(thick)
      ctx.fillStyle = thick ? colors.up : colors.down
      ctx.fillRect(xc - Math.floor(width / 2), Math.min(from, to), width, Math.max(width, Math.abs(to - from)))
    }
    segment(yOpen, yTurn, first)
    if (bar.turn !== undefined) segment(yTurn, yClose, yang)
    const previous = frame.bars[index - 1]
    if (previous && previous.close === bar.open) {
      const width = widthOf(first)
      ctx.fillStyle = first ? colors.up : colors.down
      const xPrevious = px(frame.time.xOf(index - 1), dpr)
      ctx.fillRect(xPrevious, Math.round(yOpen) - Math.floor(width / 2), xc - xPrevious, width)
    }
  }
}

/**
 * Point & figure：一列从 low 到 high，每格（bar.box）画一个字母，涨的列画 X、跌的列画 O。字母大小取格高与柱距里小的那个，
 * 留一点边；格子画不出字母（高度不到 MIN_GLYPH 个 CSS 像素）时整列画成一条竖线。只画窗格里看得见的格。
 */
export function drawPointFigure(ctx: Ctx, frame: Frame, extent: Extent) {
  const { dpr, paneHeight } = frame.layout
  const { colors } = frame.options
  // 字母的中心与半宽（设备像素），按颜色分两堆，各画一次。
  const crosses: number[] = []
  const rings: number[] = []
  const stroke = Math.max(1, Math.round(1.5 * dpr))
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const box = bar.box ?? bar.high - bar.low
    if (!(box > 0)) continue
    const up = bar.close >= bar.open
    const count = Math.max(1, Math.round((bar.high - bar.low) / box))
    const xc = px(frame.time.xOf(index), dpr)
    const yHigh = frame.price.yOf(bar.high)
    const yLow = frame.price.yOf(bar.low)
    const cell = (yLow - yHigh) / count
    const size = Math.min(cell, frame.time.barSpacing) - 1
    if (size < MIN_GLYPH) {
      ctx.fillStyle = up ? colors.up : colors.down
      const width = Math.max(1, Math.round(dpr))
      ctx.fillRect(xc - Math.floor(width / 2), yHigh * dpr, width, Math.max(width, (yLow - yHigh) * dpr))
      continue
    }
    const half = (size / 2) * dpr
    // 只画窗格里看得见的格：第 row 格（从下往上）的中心在 yLow − (row + 0.5) × cell。
    const first = Math.max(0, Math.floor((yLow - paneHeight - size) / cell))
    const last = Math.min(count - 1, Math.ceil((yLow + size) / cell))
    for (let row = first; row <= last; row++) {
      const yc = (yLow - (row + 0.5) * cell) * dpr
      ;(up ? crosses : rings).push(xc, yc, half)
    }
  }
  ctx.lineWidth = stroke
  if (crosses.length > 0) {
    ctx.strokeStyle = colors.up
    ctx.beginPath()
    for (let at = 0; at < crosses.length; at += 3) {
      const [x, y, half] = [crosses[at], crosses[at + 1], crosses[at + 2]]
      ctx.moveTo(x - half, y - half)
      ctx.lineTo(x + half, y + half)
      ctx.moveTo(x - half, y + half)
      ctx.lineTo(x + half, y - half)
    }
    ctx.stroke()
  }
  if (rings.length > 0) {
    ctx.strokeStyle = colors.down
    ctx.beginPath()
    for (let at = 0; at < rings.length; at += 3) {
      const [x, y, half] = [rings[at], rings[at + 1], rings[at + 2]]
      ctx.moveTo(x + half, y)
      ctx.arc(x, y, half, 0, Math.PI * 2)
    }
    ctx.stroke()
  }
}
