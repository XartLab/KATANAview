// SPDX-License-Identifier: AGPL-3.0-only
import { CANDLE, flatBarHeight, wickWidth } from './candle-geometry'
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
  // 按颜色存扁平三元组 [x, y, height, ...]，免去每列分配 Box 对象；width 恒为 wick。
  const lines = new Map<string, number[]>()
  const invWick = 1 / wick
  let index = extent.from
  let nextCol = index <= extent.to ? columnOf(index) : 0
  while (index <= extent.to) {
    const column = nextCol
    // 同一个像素列（影线那么宽的一格）里的几根并成一条线；只画影线的档每根各一条。
    const cell = Math.floor(column * invWick)
    let end = index
    if (detail === 'columns') {
      while (end < extent.to) {
        const cand = columnOf(end + 1)
        if (Math.floor(cand * invWick) !== cell) {
          nextCol = cand
          break
        }
        end++
      }
      if (end === extent.to) nextCol = 0
    } else if (index < extent.to) {
      nextCol = columnOf(index + 1)
    }
    let first = -1
    let last = -1
    let high = -Infinity
    let low = Infinity
    for (let at = index; at <= end; at++) {
      const bar = frame.bars[at]
      if (!bar) continue
      if (first < 0) first = at
      last = at
      if (bar.high > high) high = bar.high
      if (bar.low < low) low = bar.low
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
      const top = Math.round(a < b ? a : b)
      const bottom = Math.round(a > b ? a : b)
      const center = wick % 2 === 1 ? column + 0.5 : column
      const x = detail === 'columns' ? cell * wick : center - wick / 2
      // 整列就是一根一字：画成至少 3 个 CSS 像素高的横条，缩得再窄也看得出（影线只有 1 像素高会被当成一个点）。
      const flatBox = first === last && flat !== null
      const height = flatBox ? flatBarHeight(dpr) : Math.max(1, bottom - top)
      const y = flatBox ? Math.round(top - height / 2) : top
      let list = lines.get(color)
      if (!list) {
        list = []
        lines.set(color, list)
      }
      list.push(x, y, height)
    }
    index = end + 1
  }
  for (const [color, coords] of lines) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let i = 0; i < coords.length; i += 3) ctx.rect(coords[i], coords[i + 1], wick, coords[i + 2])
    ctx.fill()
  }
}
