// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatQuantity } from '@katana-ui/react/quant/format'
import { niceStep, type CumPoint, type DepthCurve } from './depth-chart-model'

// 深度曲线的画法：中间价居中，左边买盘、右边卖盘，各是一条累计挂单量的阶梯线加线下的面积；右边是量的刻度，下面是价格的刻度。
// 版式照 zadescoxp/order-flow-screener（Apache-2.0，提交 3b895b7）components/DepthOfMarket.tsx 的 draw，2026-11-12 读自其源码；
// 颜色、字体取我们的 token，从主线程读好交给 Worker（readDepthPalette）。面积用线的颜色铺淡淡一层（参照用渐变，这里用固定透明度）。

export type DepthPalette = {
  bid: string
  ask: string
  muted: string
  grid: string
  guide: string
}

/** 从元素上读主题色（主线程用）：买卖两色跟市场深度、热力图用同一对（--bid、--ask）。 */
export function readDepthPalette(element: Element): DepthPalette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    bid: css('--bid'),
    ask: css('--ask'),
    muted: css('--ink-300'),
    grid: css('--line-100'),
    guide: css('--ink-100'),
  }
}

/** 右边量刻度的宽、下边价刻度的高、图顶留白（CSS 像素）。 */
export const AXIS_WIDTH = 56
export const AXIS_HEIGHT = 20
export const TOP = 8
const AREA_ALPHA = 0.18
/** 价刻度的文字离图边至少这么远才画，免得被量刻度或左边缘切掉。 */
const LABEL_EDGE = 30
/** 价刻度大约每这么多像素一个。 */
const PRICE_TICK_GAP = 90
const VALUE_TICKS = 4

/** 图的范围（CSS 像素）。 */
export function plotBox(width: number, height: number) {
  return { right: Math.max(0, width - AXIS_WIDTH), top: TOP, bottom: Math.max(TOP, height - AXIS_HEIGHT) }
}

/** 指针横坐标对应的价格；在量刻度那一栏里是 null。 */
export function priceAtX(curve: DepthCurve, width: number, x: number): number | null {
  const { right } = plotBox(width, 0)
  if (right <= 0 || x < 0 || x > right) return null
  return curve.min + (x / right) * (curve.max - curve.min)
}

export type DepthDrawOptions = {
  width: number
  height: number
  palette: DepthPalette
  font: string
  /** 价格刻度的小数位。 */
  decimals: number
  /** 指针处的价格；没有是 null。 */
  hover: number | null
}

export function drawDepthChart(g: Context2D, curve: DepthCurve | null, options: DepthDrawOptions): void {
  const { width, height, palette, font, decimals, hover } = options
  g.clearRect(0, 0, width, height)
  if (!curve) return
  const { right, top, bottom } = plotBox(width, height)
  if (right <= 0 || bottom <= top) return
  const x = (price: number) => ((price - curve.min) / (curve.max - curve.min)) * right
  const y = (value: number) => top + ((curve.top - value) / curve.top) * (bottom - top)

  g.font = font
  g.textBaseline = 'middle'
  // 量的刻度：右栏写数，图里拉虚线。
  const valueStep = niceStep(curve.top, VALUE_TICKS)
  g.textAlign = 'right'
  g.lineWidth = 1
  g.setLineDash([2, 4])
  for (let value = valueStep; value <= curve.top; value += valueStep) {
    const at = Math.round(y(value)) + 0.5
    if (at < top + 4 || at > bottom - 4) continue
    g.strokeStyle = palette.grid
    g.beginPath()
    g.moveTo(0, at)
    g.lineTo(right, at)
    g.stroke()
    g.fillStyle = palette.muted
    g.fillText(formatQuantity(value, 'base'), width - 6, at)
  }
  g.setLineDash([])

  const side = (points: readonly CumPoint[], color: string, edge: number) => {
    g.beginPath()
    g.moveTo(x(curve.mid), bottom)
    let previous = bottom
    for (const point of points) {
      g.lineTo(x(point.price), previous)
      previous = y(point.cum)
      g.lineTo(x(point.price), previous)
    }
    g.lineTo(edge, previous)
    g.lineTo(edge, bottom)
    g.closePath()
    g.globalAlpha = AREA_ALPHA
    g.fillStyle = color
    g.fill()
    g.globalAlpha = 1
    g.lineWidth = 1.5
    g.lineJoin = 'round'
    g.strokeStyle = color
    g.stroke()
  }
  side(curve.bids, palette.bid, 0)
  side(curve.asks, palette.ask, right)

  // 中间价处一条竖的虚线。
  const middle = Math.round(x(curve.mid)) + 0.5
  g.lineWidth = 1
  g.strokeStyle = palette.muted
  g.setLineDash([3, 3])
  g.beginPath()
  g.moveTo(middle, top)
  g.lineTo(middle, bottom)
  g.stroke()
  g.setLineDash([])

  if (hover !== null) {
    if (hover >= curve.min && hover <= curve.max) {
      const at = Math.round(x(hover)) + 0.5
      g.strokeStyle = palette.guide
      g.beginPath()
      g.moveTo(at, top)
      g.lineTo(at, bottom)
      g.stroke()
    } else {
      const edge = hover < curve.min ? 0.5 : Math.max(0.5, right - 0.5)
      g.save()
      g.strokeStyle = palette.guide
      g.globalAlpha = 0.65
      g.setLineDash([3, 3])
      g.beginPath()
      g.moveTo(edge, top)
      g.lineTo(edge, bottom)
      g.stroke()
      g.restore()
    }
  }

  // 价格刻度。
  g.fillStyle = palette.grid
  g.fillRect(0, bottom, right, 1)
  g.fillStyle = palette.muted
  g.textAlign = 'center'
  const priceStep = niceStep(curve.max - curve.min, Math.max(2, Math.floor(right / PRICE_TICK_GAP)))
  for (let price = Math.ceil(curve.min / priceStep) * priceStep; price <= curve.max; price += priceStep) {
    const at = x(price)
    if (at < LABEL_EDGE || at > right - LABEL_EDGE) continue
    g.fillText(price.toFixed(decimals), at, bottom + AXIS_HEIGHT / 2 + 1)
  }
}
