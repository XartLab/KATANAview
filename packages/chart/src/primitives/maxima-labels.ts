// SPDX-License-Identifier: AGPL-3.0-only
import { swingPoints, visibleExtremes } from '../model/maxima'
import { wickWidth } from '../render/candle-geometry'
import { withAlpha } from '../render/canvas'
import type { ChartPrimitive, PrimitiveScope } from './primitive'

// 内置可画层：极值标注（可见范围的最高最低，或波段高低点）。

/**
 * 极值标注照 OpenMarket：圆点（半径 2px）落在最高（最低）价那一点，一根 25px 的引线连到价格框；框半透明、圆角 4px、左右留 6px，
 * 字 12px、700 粗；离图左边不到 100px 时标在点的右边，否则在左边。价格写全（不缩成 K / M），波段模式在后面带上相对上一点的涨跌幅（第一点写 0.0%）。
 * 点和引线对齐到影线那一列与整像素上（引线与影线一样粗），框和字跟着引线走。
 */
const MAXIMA = {
  font: 12,
  weight: 700,
  padding: 6,
  height: 14,
  radius: 4,
  leader: 25,
  dot: 2,
  flip: 100,
  backdrop: 0.3,
  /** 挪到图例下面时离图例多远（CSS 像素）。 */
  clear: 2,
}

/** 设备像素的矩形：左上角与右下角。 */
type Rect = { left: number; top: number; right: number; bottom: number }

/**
 * 标注框放哪：照默认，框的竖直中线对着引线（引线是横的）；框压到宿主的图例（avoid）上时，整个框挪到图例下面空一个间距的地方，
 * 引线改成从点斜着连到框的近边中点。没压到就跟以前一样。画在图上的标注不跟图例抢位置（issue #218）。TradingView 没有同类的
 * 极值标注可参照（待核对），它的图例固定在图的左上角（2026-10-14 读自 Charting Library 文档「Legend」）；挪到图例下面是我们自己定的。
 */
export function placeLabel(
  box: { left: number; level: number; width: number; height: number },
  avoid: Rect | null,
  gap: number,
): { left: number; top: number; centerY: number } {
  const top = box.level - box.height / 2
  const hit =
    avoid !== null &&
    box.left < avoid.right &&
    avoid.left < box.left + box.width &&
    top < avoid.bottom &&
    avoid.top < top + box.height
  const placed = hit ? avoid.bottom + gap : top
  return { left: box.left, top: placed, centerY: placed + box.height / 2 }
}

const fontFamily = (font: string) => font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')

/** 这一帧要标的极值点与写的字；不标（关着、隐藏图型）是空。 */
function maximaPoints(scope: PrimitiveScope): { index: number; price: number; text: string }[] {
  const mode = scope.options.maxima
  // 隐藏图型不画主图的价格，极值也是价格标注（见 render/series.ts 的 hidden）。
  if (mode === 'off' || scope.options.seriesType === 'hidden') return []
  const points =
    mode === 'basic'
      ? visibleExtremes(scope.bars, scope.visible.from, scope.visible.to)
      : swingPoints(scope.bars, scope.visible.from, scope.visible.to)
  return points.map((point, index) => {
    const price = point.price.toFixed(scope.precision)
    const change =
      point.change === null
        ? ''
        : index === 0
          ? ' (0.0%)'
          : ` (${point.change >= 0 ? '+' : ''}${(point.change * 100).toFixed(1)}%)`
    return { index: point.index, price: point.price, text: price + change }
  })
}

const maximaFont = (scope: PrimitiveScope) =>
  `${MAXIMA.weight} ${MAXIMA.font * scope.dpr}px ${fontFamily(scope.options.font)}`

/**
 * 极值标注占的地方（窗格内的 CSS 像素）：从极值点经引线到价格框，按默认位置（不算为图例、形状标注挪开之后的）。
 * 别的可画层（K 线徽标，bar-badges.ts）拿它来躲开，不跟极值标注叠在一起。
 */
export function maximaBoxes(scope: PrimitiveScope): Rect[] {
  const points = maximaPoints(scope)
  if (points.length === 0) return []
  const { ctx, dpr } = scope
  ctx.save()
  ctx.font = maximaFont(scope)
  const boxes = points.map(({ index, price, text }) => {
    const x = scope.x(index)
    const y = scope.y(price)
    const width = ctx.measureText(text).width / dpr + 2 * MAXIMA.padding
    const height = MAXIMA.height + MAXIMA.padding
    const toRight = x < MAXIMA.flip
    const left = toRight ? x - MAXIMA.dot : x - MAXIMA.leader - width
    const right = toRight ? x + MAXIMA.leader + width : x + MAXIMA.dot
    return { left, right, top: y - height / 2, bottom: y + height / 2 }
  })
  ctx.restore()
  return boxes
}

export function maximaPrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      const points = maximaPoints(scope)
      if (points.length === 0) return
      const { ctx } = scope
      ctx.font = maximaFont(scope)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      // 指标的形状标注（脚本的 marker 输出）是按时间定位的数据点，不让位；最高价标注绕开它们的外框。
      const blocks = scope.studyShapes().map((item) => item.box)
      for (const point of points) maximaLabel(scope, point.index, scope.y(point.price), point.text, blocks)
    },
  }
}

function maximaLabel(scope: PrimitiveScope, index: number, y: number, text: string, blocks: readonly Rect[]) {
  const { ctx, dpr } = scope
  if (y < -50 || y > scope.height + 50) return
  const colors = scope.options.colors
  const line = wickWidth(dpr)
  const x = scope.column(index)
  const level = Math.round(y * dpr) + (line % 2) / 2
  const padding = MAXIMA.padding * dpr
  const width = ctx.measureText(text).width + 2 * padding
  const height = MAXIMA.height * dpr + padding
  const toRight = scope.x(index) < MAXIMA.flip
  const end = toRight ? x + MAXIMA.leader * dpr : x - MAXIMA.leader * dpr
  const legend = scope.legend
  const avoidLegend = legend && {
    left: legend.left * dpr,
    top: legend.top * dpr,
    right: legend.right * dpr,
    bottom: legend.bottom * dpr,
  }
  let placed = placeLabel({ left: toRight ? end : end - width, level, width, height }, avoidLegend, MAXIMA.clear * dpr)
  // 再绕开指标形状标注的外框：压到哪块就挪到它下面，最多按块数挪几次。
  for (let pass = 0; pass < blocks.length; pass++) {
    const hit = blocks.find(
      (block) =>
        placed.left < block.right * dpr &&
        block.left * dpr < placed.left + width &&
        placed.top < block.bottom * dpr &&
        block.top * dpr < placed.top + height,
    )
    if (!hit) break
    placed = {
      left: placed.left,
      top: hit.bottom * dpr + MAXIMA.clear * dpr,
      centerY: hit.bottom * dpr + MAXIMA.clear * dpr + height / 2,
    }
  }
  const { left, top, centerY } = placed
  // 点落在图例底下时，引线从图例的边上才开始画：不从图例的字上穿过去（点本身只有 4px，留着）。
  ctx.save()
  if (legend) {
    ctx.beginPath()
    ctx.rect(-1e5, -1e5, 2e5, 2e5)
    ctx.rect(
      legend.left * dpr,
      legend.top * dpr,
      (legend.right - legend.left) * dpr,
      (legend.bottom - legend.top) * dpr,
    )
    ctx.clip('evenodd')
  }
  ctx.strokeStyle = colors.crosshairLabelText
  ctx.lineWidth = line
  ctx.beginPath()
  ctx.moveTo(x, level)
  ctx.lineTo(end, centerY)
  ctx.stroke()
  ctx.restore()
  ctx.fillStyle = colors.crosshairLabelText
  ctx.beginPath()
  ctx.arc(x, level, MAXIMA.dot * dpr, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = withAlpha(colors.crosshairLabel, MAXIMA.backdrop)
  ctx.beginPath()
  ctx.roundRect(left, top, width, height, MAXIMA.radius * dpr)
  ctx.fill()
  ctx.fillStyle = colors.crosshairLabelText
  ctx.fillText(text, left + width / 2, top + height / 2 + dpr)
}
