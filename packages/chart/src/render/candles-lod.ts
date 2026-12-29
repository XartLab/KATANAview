// SPDX-License-Identifier: AGPL-3.0-only
import { CANDLE, flatBarHeight, wickWidth, type Box } from './candle-geometry'
import { px, type Ctx } from './canvas'
import { flatTrend, type Frame } from './frame'

// 密集 K 线的简化画法（#1407）。每根的间距（CSS 像素）窄于 CANDLE.wicksBelow 时实体看不清，只画影线（最高到最低）；
// 窄于 CANDLE.columnsBelow 时一个像素列里挤着几根，按列合并：每列一条线，取这一列的最高、最低，
// 涨跌色按这一列第一根的开盘和最后一根的收盘定。合并后高低范围与不合并时相同，画面肉眼一致。
// 出处：Vela 0.8.4 实测，2026-10-28（只看行为，没有读它的代码）；阈值 3 px、1 px 是 #1407 定的。

/** 这个间距该用哪一档画法。 */
export function candleDetail(spacing: number): 'full' | 'wicks' | 'columns' {
  if (spacing < CANDLE.columnsBelow) return 'columns'
  return spacing < CANDLE.wicksBelow ? 'wicks' : 'full'
}

export function drawCandlesLod(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number },
  detail: 'wicks' | 'columns',
  hollow: boolean,
  paint?: (index: number) => string | null | undefined,
) {
  const { dpr } = frame.layout
  const { colors } = frame.options
  const wick = wickWidth(dpr)
  const columnOf = (index: number) => px(frame.time.xOf(index), dpr)
  const lines = new Map<string, Box[]>()
  let index = extent.from
  while (index <= extent.to) {
    const column = columnOf(index)
    // 同一个像素列（影线那么宽的一格）里的几根并成一条线；只画影线的档每根各一条。
    const cell = Math.floor(column / wick)
    let end = index
    if (detail === 'columns') while (end < extent.to && Math.floor(columnOf(end + 1) / wick) === cell) end++
    let first = -1
    let last = -1
    let high = -Infinity
    let low = Infinity
    for (let at = index; at <= end; at++) {
      const bar = frame.bars[at]
      if (!bar) continue
      if (first < 0) first = at
      last = at
      high = Math.max(high, bar.high)
      low = Math.min(low, bar.low)
    }
    if (first >= 0) {
      const opening = frame.bars[first]
      const closing = frame.bars[last]
      const reference =
        hollow || frame.options.candleDirection === 'prevClose'
          ? (frame.bars[first - 1]?.close ?? opening.open)
          : opening.open
      // 一字板：颜色跟蜡烛是同一个结果（flatTrend），这一列收在一字板上就按它；拿不到参考价是中性色。
      const flat = flatTrend(frame.options, frame.bars, last)
      const color =
        paint?.(first) ??
        (flat
          ? flat === 'neutral'
            ? colors.prevClose
            : flat === 'up'
              ? colors.upWick
              : colors.downWick
          : closing.close >= reference
            ? colors.upWick
            : colors.downWick)
      const a = frame.price.yOf(high) * dpr
      const b = frame.price.yOf(low) * dpr
      const rawTop = Math.min(a, b)
      const top = Math.round(rawTop)
      const bottom = Math.round(Math.max(a, b))
      const center = wick % 2 === 1 ? column + 0.5 : column
      const x = detail === 'columns' ? cell * wick : center - wick / 2
      // 整列就是一根一字：画成至少 3 个 CSS 像素高的横条，缩得再窄也看得出（影线只有 1 像素高会被当成一个点）。
      const flatBox = first === last && flat !== null
      const height = flatBox ? flatBarHeight(dpr) : Math.max(1, bottom - top)
      const box = { x, y: flatBox ? Math.round(rawTop - height / 2) : top, width: wick, height }
      const list = lines.get(color)
      if (list) list.push(box)
      else lines.set(color, [box])
    }
    index = end + 1
  }
  for (const [color, boxes] of lines) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (const box of boxes) ctx.rect(box.x, box.y, box.width, box.height)
    ctx.fill()
  }
}
