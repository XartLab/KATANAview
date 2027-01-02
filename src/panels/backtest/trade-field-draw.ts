// SPDX-License-Identifier: AGPL-3.0-only
import { placeOf, ticksOf, type Scale } from './trade-field-model'

// 「复盘」页的画面。每个量都朝目标值靠过去，所以拖线、排队、选一段随时可以打断，不会跳。

export type Palette = {
  up: string
  down: string
  fee: string
  ink: string
  muted: string
  line: string
  font: string
}

export type Target = {
  /** 每一根排第几。 */
  rank: Float64Array
  end: Float64Array
  low: Float64Array
  high: Float64Array
  /** 0 亏，1 赚，2 被手续费吃掉。 */
  tone: Uint8Array
  /** 被止损或止盈截断的。 */
  cut: Uint8Array
  /** 按名次累计：现在的和原来的。 */
  curve: Float64Array
  ghost: Float64Array
  /** 没扣手续费的累计：跟 curve 之间那一块就是手续费。 */
  gross: Float64Array
  scale: Scale
  selection: readonly [number, number] | null
  /** 有没有拖止损止盈。 */
  trying: boolean
}

export type Live = {
  rank: Float64Array
  end: Float64Array
  low: Float64Array
  high: Float64Array
  light: Float64Array
  curve: Float64Array
  gross: Float64Array
  top: number
  bottom: number
}

export const GUTTER = 76
const LEFT = 12
const CURVE = 0.36

export type Box = { width: number; height: number }

export const plotOf = ({ width, height }: Box) => {
  const split = Math.round(height * CURVE)
  return { left: LEFT, right: width - GUTTER, curveTop: 28, curveBottom: split, top: split + 22, bottom: height - 10 }
}

export const xOf = (box: Box, rank: number, count: number) => {
  const { left, right } = plotOf(box)
  return left + ((rank + 0.5) / Math.max(1, count)) * (right - left)
}

export const rankAt = (box: Box, x: number, count: number) => {
  const { left, right } = plotOf(box)
  return Math.min(count - 1, Math.max(0, Math.floor(((x - left) / (right - left)) * count)))
}

export const yOf = (box: Box, scale: Scale, value: number) => {
  const { top, bottom } = plotOf(box)
  return top + placeOf(scale, value) * (bottom - top)
}

/** 换了一组参数，笔数不一样：从原来那张图同样的位置变过去。 */
export function startLive(target: Target, from: Live | null = null): Live {
  const count = target.rank.length
  const old = from?.curve.length ?? 0
  if (from && old > 0) {
    const order = new Int32Array(old)
    from.rank.forEach((rank, index) => (order[Math.min(old - 1, Math.max(0, Math.round(rank)))] = index))
    const spot = (rank: number) => Math.min(old - 1, Math.floor((rank / count) * old))
    const byTrade = (list: Float64Array) => Float64Array.from(target.rank, (rank) => list[order[spot(rank)]!]!)
    const byRank = (list: Float64Array) => Float64Array.from({ length: count }, (_, rank) => list[spot(rank)]!)
    return {
      rank: target.rank.slice(),
      end: byTrade(from.end),
      low: byTrade(from.low),
      high: byTrade(from.high),
      light: byTrade(from.light),
      curve: byRank(from.curve),
      gross: byRank(from.gross),
      top: from.top,
      bottom: from.bottom,
    }
  }
  return {
    rank: target.rank.slice(),
    end: new Float64Array(count),
    low: new Float64Array(count),
    high: new Float64Array(count),
    light: new Float64Array(count).fill(1),
    curve: new Float64Array(count),
    gross: new Float64Array(count),
    top: 0,
    bottom: 0,
  }
}

/** 往目标走一步，返回还在不在动。reveal 之后的交易还没发生，收在零线上。 */
export function stepLive(live: Live, target: Target, reveal: number, dt: number): boolean {
  const pull = 1 - Math.exp(-dt / 85)
  let moving = false
  const ease = (list: Float64Array, index: number, to: number, close: number) => {
    const gap = to - list[index]!
    if (Math.abs(gap) <= close) {
      list[index] = to
      return
    }
    list[index] = list[index]! + gap * pull
    moving = true
  }
  const count = target.rank.length
  const edge = reveal * count
  let most = 0
  let least = 0
  for (let index = 0; index < count; index++) {
    most = Math.max(most, target.curve[index]!, target.ghost[index]!, target.gross[index]!)
    least = Math.min(least, target.curve[index]!, target.ghost[index]!)
  }
  const near = Math.max(1e-6, (most - least) * 0.0005)
  for (let index = 0; index < count; index++) {
    const rank = target.rank[index]!
    const shown = rank < edge
    const inside = !target.selection || (rank >= target.selection[0] && rank <= target.selection[1])
    ease(live.rank, index, rank, 0.02)
    ease(live.end, index, shown ? target.end[index]! : 0, 1e-4)
    ease(live.low, index, shown ? target.low[index]! : 0, 1e-4)
    ease(live.high, index, shown ? target.high[index]! : 0, 1e-4)
    ease(live.light, index, shown ? (inside ? 1 : 0.14) : 0, 0.01)
    ease(live.curve, index, target.curve[index]!, near)
    ease(live.gross, index, target.gross[index]!, near)
  }
  const pair = new Float64Array([live.top, live.bottom])
  if (live.top === live.bottom) pair.set([most, least])
  ease(pair, 0, most, near)
  ease(pair, 1, least, near)
  live.top = pair[0]!
  live.bottom = pair[1]!
  return moving || reveal < 1
}

export function curveY(box: Box, live: Live, value: number) {
  const { curveTop, curveBottom } = plotOf(box)
  const span = live.top - live.bottom || 1
  return curveTop + ((live.top - value) / span) * (curveBottom - curveTop)
}

export type Frame = {
  box: Box
  live: Live
  target: Target
  palette: Palette
  reveal: number
  hover: number | null
  feeText: string
  /** 一共付了多少手续费，写在削掉的那一块旁边。 */
  feeTotal: string
  /** 正在用的止损止盈线，旁边不写刻度。 */
  rules: readonly number[]
}

export function drawField(ctx: CanvasRenderingContext2D, frame: Frame) {
  const { box, live, target, palette, reveal, hover } = frame
  const count = target.rank.length
  const plot = plotOf(box)
  ctx.clearRect(0, 0, box.width, box.height)
  if (!count) return
  drawCurve(ctx, frame)
  const zero = yOf(box, target.scale, 0)
  const gate = yOf(box, target.scale, target.scale.fee)
  // 手续费门槛：平在这条带子里的，方向对了也是亏。
  if (target.scale.fee > 0) {
    ctx.globalAlpha = 0.16
    ctx.fillStyle = palette.fee
    ctx.fillRect(plot.left, gate, plot.right - plot.left, zero - gate)
    ctx.globalAlpha = 1
    ctx.fillStyle = palette.fee
    ctx.font = palette.font
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(frame.feeText, plot.right + 8, Math.min(zero - 7, (gate + zero) / 2))
  }
  ctx.fillStyle = palette.line
  ctx.fillRect(plot.left, Math.round(zero), plot.right - plot.left, 1)
  ctx.fillStyle = palette.muted
  ctx.font = palette.font
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (const value of ticksOf(target.scale, plot.bottom - plot.top)) {
    const y = yOf(box, target.scale, value)
    if (frame.rules.some((rule) => Math.abs(y - yOf(box, target.scale, rule)) < 16)) continue
    ctx.fillText(`${value > 0 ? '+' : ''}${value}%`, plot.right + 8, y)
  }
  const gap = (plot.right - plot.left) / count
  const width = Math.min(4, Math.max(1, gap * 0.42))
  const dot = Math.min(4, Math.max(1.3, gap * 0.44))
  const colors = [palette.down, palette.up, palette.fee]
  for (let index = 0; index < count; index++) {
    const light = live.light[index]!
    if (light < 0.01) continue
    const x = plot.left + ((live.rank[index]! + 0.5) / count) * (plot.right - plot.left)
    const strong = hover === target.rank[index]
    const high = yOf(box, target.scale, live.high[index]!)
    const low = yOf(box, target.scale, live.low[index]!)
    const end = yOf(box, target.scale, live.end[index]!)
    ctx.fillStyle = colors[target.tone[index]!]!
    ctx.globalAlpha = light * (strong ? 0.75 : 0.26)
    ctx.fillRect(x - width / 2, high, width, Math.max(1, low - high))
    ctx.globalAlpha = light
    ctx.beginPath()
    if (target.cut[index]) ctx.rect(x - dot * 1.3, end - 1, dot * 2.6, 2)
    else ctx.arc(x, end, strong ? dot + 1.5 : dot, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  if (hover !== null && reveal >= 1) {
    const x = xOf(box, hover, count)
    ctx.fillStyle = palette.muted
    ctx.globalAlpha = 0.5
    ctx.fillRect(Math.round(x), plot.curveTop, 1, plot.bottom - plot.curveTop)
    ctx.globalAlpha = 1
  }
}

function drawCurve(ctx: CanvasRenderingContext2D, { box, live, target, palette, reveal, feeTotal }: Frame) {
  const count = target.rank.length
  const plot = plotOf(box)
  const zero = curveY(box, live, 0)
  ctx.fillStyle = palette.line
  ctx.fillRect(plot.left, Math.round(zero), plot.right - plot.left, 1)
  const last = Math.min(count - 1, Math.max(0, Math.ceil(reveal * count) - 1))
  const trace = (values: Float64Array, until: number) => {
    ctx.beginPath()
    ctx.moveTo(plot.left, zero)
    for (let rank = 0; rank <= until; rank++) ctx.lineTo(xOf(box, rank, count), curveY(box, live, values[rank]!))
  }
  ctx.lineJoin = 'round'
  if (target.trying) {
    trace(target.ghost, last)
    ctx.strokeStyle = palette.muted
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }
  // 毛利到净利之间削掉的一块：手续费。
  ctx.beginPath()
  ctx.moveTo(plot.left, zero)
  for (let rank = 0; rank <= last; rank++) ctx.lineTo(xOf(box, rank, count), curveY(box, live, live.gross[rank]!))
  for (let rank = last; rank >= 0; rank--) ctx.lineTo(xOf(box, rank, count), curveY(box, live, live.curve[rank]!))
  ctx.closePath()
  ctx.fillStyle = palette.fee
  ctx.globalAlpha = 0.26
  ctx.fill()
  ctx.globalAlpha = 1
  const cutTop = curveY(box, live, live.gross[last]!)
  const cutBottom = curveY(box, live, live.curve[last]!)
  if (cutBottom - cutTop > 14) {
    ctx.font = palette.font
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(feeTotal, plot.right + 8, (cutTop + cutBottom) / 2)
  }
  const color = live.curve[last]! >= 0 ? palette.up : palette.down
  trace(live.curve, last)
  ctx.strokeStyle = color
  ctx.lineWidth = 1.75
  ctx.stroke()
  const headX = xOf(box, last, count)
  const headY = curveY(box, live, live.curve[last]!)
  ctx.lineTo(headX, zero)
  ctx.closePath()
  const shade = ctx.createLinearGradient(0, headY, 0, zero)
  shade.addColorStop(0, color)
  shade.addColorStop(1, 'transparent')
  ctx.globalAlpha = 0.16
  ctx.fillStyle = shade
  ctx.fill()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(headX, headY, 9, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.beginPath()
  ctx.arc(headX, headY, 3, 0, Math.PI * 2)
  ctx.fill()
  if (!target.selection) return
  const [from, to] = target.selection
  const half = (plot.right - plot.left) / count / 2
  ctx.fillStyle = palette.ink
  ctx.globalAlpha = 0.07
  ctx.fillRect(xOf(box, from, count) - half, 4, xOf(box, to, count) - xOf(box, from, count) + half * 2, box.height - 8)
  ctx.globalAlpha = 1
}
