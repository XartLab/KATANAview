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
}

const fontFamily = (font: string) => font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')

export function maximaPrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      const mode = scope.options.maxima
      // 隐藏图型不画主图的价格，极值也是价格标注（见 render/series.ts 的 hidden）。
      if (mode === 'off' || scope.options.seriesType === 'hidden') return
      const points =
        mode === 'basic'
          ? visibleExtremes(scope.bars, scope.visible.from, scope.visible.to)
          : swingPoints(scope.bars, scope.visible.from, scope.visible.to)
      const { ctx, dpr } = scope
      ctx.font = `${MAXIMA.weight} ${MAXIMA.font * dpr}px ${fontFamily(scope.options.font)}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      points.forEach((point, index) => {
        const price = point.price.toFixed(scope.precision)
        const change =
          point.change === null
            ? ''
            : index === 0
              ? ' (0.0%)'
              : ` (${point.change >= 0 ? '+' : ''}${(point.change * 100).toFixed(1)}%)`
        maximaLabel(scope, point.index, scope.y(point.price), price + change)
      })
    },
  }
}

function maximaLabel(scope: PrimitiveScope, index: number, y: number, text: string) {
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
  const left = toRight ? end : end - width
  const top = level - height / 2
  ctx.strokeStyle = colors.crosshairLabelText
  ctx.lineWidth = line
  ctx.beginPath()
  ctx.moveTo(x, level)
  ctx.lineTo(end, level)
  ctx.stroke()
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
