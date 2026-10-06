// 内置可画层：极值标注、价格轴最高 / 最低、动量箭头、线类图脉冲。都只经可画层接口（primitive.ts）上图，
// 跟外部加的东西走同一条路；引擎创建时挂上，读 options 决定画不画。

import { wickWidth } from './candle'
import { swingPoints, visibleExtremes, type Extreme } from './maxima'
import { easeOutCubic, Momentum, MOTION } from './motion'
import type { ChartPrimitive, PrimitiveScope } from './primitive'
import { dashedRow, withAlpha } from './render'
import type { AxisLabelMode, ChartOptions } from './types'

const hasLine = (mode: AxisLabelMode) => mode === 'line' || mode === 'both'
const hasLabel = (mode: AxisLabelMode) => mode === 'label' || mode === 'both'
const extremeColor = (options: ChartOptions, point: Extreme) => point.type === 'high' ? options.colors.up : options.colors.down

/**
 * 极值标注照 OpenMarket：圆点（半径 2px）落在最高（最低）价那一点，一根 25px 的引线连到价格框；框半透明、圆角 4px、左右留 6px，
 * 字 12px、700 粗；离图左边不到 100px 时标在点的右边，否则在左边。价格写全（不缩成 K / M），波段模式在后面带上相对上一点的涨跌幅（第一点写 0.0%）。
 * 点和引线对齐到影线那一列与整像素上（引线与影线一样粗），框和字跟着引线走。
 */
const MAXIMA = { font: 12, weight: 700, padding: 6, height: 14, radius: 4, leader: 25, dot: 2, flip: 100, backdrop: 0.3 }

const fontFamily = (font: string) => font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')

export function maximaPrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      const mode = scope.options.maxima
      if (mode === 'off') return
      const points = mode === 'basic' ? visibleExtremes(scope.bars, scope.visible.from, scope.visible.to) : swingPoints(scope.bars, scope.visible.from, scope.visible.to)
      const { ctx, dpr } = scope
      ctx.font = `${MAXIMA.weight} ${MAXIMA.font * dpr}px ${fontFamily(scope.options.font)}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      points.forEach((point, index) => {
        const price = point.price.toFixed(scope.precision)
        const change = point.change === null ? '' : index === 0 ? ' (0.0%)' : ` (${point.change >= 0 ? '+' : ''}${(point.change * 100).toFixed(1)}%)`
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

/** 可见范围的最高 / 最低价（照 TradingView「高低价标签 / 线」）：横虚线与带名字的价格轴标签，涨色 / 跌色。 */
export function highLowPrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      if (!hasLine(scope.options.highLow)) return
      for (const point of visibleExtremes(scope.bars, scope.visible.from, scope.visible.to)) dashedRow(scope.ctx, scope.dpr, scope.width, scope.y(point.price), extremeColor(scope.options, point))
    },
    axisLabels(scope) {
      if (!hasLabel(scope.options.highLow)) return []
      return visibleExtremes(scope.bars, scope.visible.from, scope.visible.to).map((point) => ({
        price: point.price, text: scope.format(point.price), title: point.type === 'high' ? '最高' : '最低', background: extremeColor(scope.options, point),
      }))
    },
  }
}

/**
 * 动量箭头（照 OpenMarket）：最新价跳过可见范围 1% 时，最新 K 线右侧两个箭头亮起，涨朝上、跌朝下，每 1.4 秒依次闪一遍（状态机见 motion.ts 的 Momentum）。
 * 换了数据（第一根时间变了）就清零。
 */
export function momentumPrimitive(): ChartPrimitive {
  const momentum = new Momentum()
  let last = 0
  let first: number | undefined
  let active = false
  return {
    layer: 'top',
    draw(scope) {
      const { bars, options } = scope
      if (bars[0]?.time !== first) { momentum.reset(); first = bars[0]?.time }
      const dt = last ? Math.min(scope.now - last, 50) : 16.67
      last = scope.now
      active = false
      if (!options.lastPrice.momentum || bars.length === 0) return
      let high = -Infinity
      let low = Infinity
      for (let index = scope.visible.from; index <= scope.visible.to; index++) { high = Math.max(high, bars[index].high); low = Math.min(low, bars[index].low) }
      active = momentum.step(bars[bars.length - 1].close, high - low, scope.now, dt)
      if (active) drawChevrons(scope, momentum.up, momentum.down)
    },
    animating: () => active,
  }
}

function drawChevrons(scope: PrimitiveScope, up: number, down: number) {
  const { ctx, dpr, bars } = scope
  const spec = MOTION.momentum
  const index = bars.length - 1
  const unit = dpr * Math.min(2, Math.max(0.85, scope.barSpacing / 16))
  const x = (scope.x(index) + scope.barSpacing / 2) * dpr + spec.gap * unit
  const y = scope.y(bars[index].close) * dpr
  const phase = (scope.now % spec.cycleMs) / spec.cycleMs
  const half = spec.half * unit
  const height = spec.height * unit
  const spacing = spec.spacing * unit
  const offset = spec.offset * unit
  ctx.save()
  ctx.strokeStyle = withAlpha(scope.options.colors.crosshairLabelText, spec.alpha)
  ctx.lineWidth = spec.line * unit
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  // sign = -1 画朝上的一组（下面那个先亮），+1 画朝下的一组。
  const chevrons = (sign: -1 | 1, strength: number) => {
    if (strength < 0.01) return
    for (let n = 0; n < 2; n++) {
      const r = phase - spec.stagger * n
      ctx.globalAlpha = strength * (spec.floor + (1 - spec.floor) * (r >= 0 && r < spec.window ? Math.sin((r / spec.window) * Math.PI) : 0))
      const tip = y + sign * (n * spacing - spacing / 2) + sign * offset
      ctx.beginPath()
      ctx.moveTo(x - half, tip - sign * height)
      ctx.lineTo(x, tip)
      ctx.lineTo(x + half, tip - sign * height)
      ctx.stroke()
    }
  }
  chevrons(-1, up)
  chevrons(1, down)
  ctx.restore()
}

const PULSE_SERIES = new Set(['line', 'lineMarkers', 'step', 'area', 'baseline'])
const wantsPulse = (options: ChartOptions, count: number) => options.lastPrice.pulse && count > 0 && PULSE_SERIES.has(options.seriesType)

/** 线类图最新一点的呼吸脉冲（照 OpenMarket）：实心点 + 光晕，每 1.5 秒向外扩一圈。 */
export function pulsePrimitive(): ChartPrimitive {
  let on = false
  return {
    layer: 'top',
    draw(scope) {
      const { ctx, dpr, bars, options } = scope
      on = wantsPulse(options, bars.length)
      if (!on) return
      const index = bars.length - 1
      const x = scope.x(index)
      const y = scope.y(bars[index].close)
      if (x < 0 || x > scope.width || y < 0 || y > scope.height) return
      const spec = MOTION.pulse
      const color = options.colors.line
      const phase = scope.now % spec.intervalMs
      if (phase < spec.durationMs) {
        const p = easeOutCubic(phase / spec.durationMs)
        ctx.strokeStyle = withAlpha(color, spec.alpha * (1 - p))
        ctx.lineWidth = spec.width * dpr
        ctx.beginPath()
        ctx.arc(x * dpr, y * dpr, (spec.startRadius + spec.expand * p) * dpr, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = withAlpha(color, 0.25)
      ctx.beginPath()
      ctx.arc(x * dpr, y * dpr, spec.outerRadius * dpr, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowColor = color
      ctx.shadowBlur = spec.glow * dpr
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x * dpr, y * dpr, spec.innerRadius * dpr, 0, Math.PI * 2)
      ctx.fill()
    },
    animating: () => on,
  }
}

/** 引擎创建时挂上的内置可画层（每张图各一份，动量箭头有自己的状态）。 */
export const builtinPrimitives = (): ChartPrimitive[] => [maximaPrimitive(), highLowPrimitive(), momentumPrimitive(), pulsePrimitive()]
