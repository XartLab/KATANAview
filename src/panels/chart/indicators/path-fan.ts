// SPDX-License-Identifier: AGPL-3.0-only
import type { PrimitiveScope } from '@katanaview/chart'
import type { Paths } from '../../kit/order/paths'
import { token } from '../appearance/css-token'
import { signed } from '../../kit/number-text'

/** 画出来的每条线在各个横坐标上的高度，鼠标指哪条照它认。 */
export type FanView = { xs: number[]; lines: (number[] | null)[]; width: number; height: number }

const UNFOLD = 520
const easeOut = (t: number) => 1 - (1 - t) ** 3

/** 每条路在这几根柱上挣了多少；柱子对不上时间的、还没算到的是 null。 */
export function valuesIn({ paths, run }: Paths, times: readonly number[]): (number[] | null)[] {
  const all = run.pineMarket?.bars ?? []
  const first = times[0]
  let from = 0
  let to = all.length
  while (from < to) {
    const middle = (from + to) >> 1
    if (all[middle]!.time < first!) from = middle + 1
    else to = middle
  }
  return paths.map((path) => {
    if (!path || first === undefined) return null
    const start = path.equity.find((v) => v !== null) ?? 0
    let index = from
    let value = 0
    for (let back = from; back >= 0; back--) {
      const equity = path.equity[back]
      if (equity === null || equity === undefined) continue
      value = equity - start
      break
    }
    return times.map((time) => {
      while (index < all.length && all[index]!.time <= time) {
        const equity = path.equity[index++]
        if (equity !== null && equity !== undefined) value = equity - start
      }
      return value
    })
  })
}

export function pathAt({ xs, lines, width, height }: FanView, x: number, y: number): number | null {
  if (x < 0 || y < 0 || x > width || y > height || !xs.length) return null
  let column = 0
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - x) < Math.abs(xs[column]! - x)) column = i
  let best: number | null = null
  let away = Infinity
  lines.forEach((line, i) => {
    if (!line) return
    const gap = Math.abs(line[column]! - y)
    if (gap < away) [best, away] = [i, gap]
  })
  return best
}

/** moving：还有线没展开完，要接着画下一帧。 */
export function drawPaths(
  scope: PrimitiveScope,
  open: Paths,
  born: Map<number, number>,
  clock: number,
): { view: FanView | null; moving: boolean } {
  const { bars, ctx, dpr, width, height, visible, options } = scope
  const { colors } = options
  const family = token('--font-sans', 'system-ui, sans-serif')
  const from = Math.max(0, Math.floor(visible.from))
  const to = Math.min(bars.length - 1, Math.ceil(visible.to))
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.globalAlpha = 0.8
  ctx.fillStyle = colors.background
  ctx.fillRect(0, 0, width, height)
  ctx.globalAlpha = 1
  const indexes = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
  const values = valuesIn(
    open,
    indexes.map((i) => bars[i]!.time),
  )
  const seen = values.flatMap((line) => line ?? [])
  const low = Math.min(0, ...seen)
  const high = Math.max(0, ...seen)
  const top = Math.min(height * 0.2, 72)
  const bottom = height - 28
  const y = (v: number) => (high === low ? (top + bottom) / 2 : bottom - ((v - low) / (high - low)) * (bottom - top))
  const xs = indexes.map((i) => scope.x(i))
  const origin = values[open.base]
  let moving = false
  const lines = values.map((line, i) => {
    if (!line) return null
    if (!born.has(i)) born.set(i, clock)
    const t = Math.min(1, (clock - born.get(i)!) / UNFOLD)
    if (t < 1) moving = true
    const spread = easeOut(t)
    return line.map((v, k) => y(origin ? origin[k]! + (v - origin[k]!) * spread : v))
  })

  ctx.lineJoin = 'round'
  // 保本线。
  ctx.strokeStyle = colors.textMuted
  ctx.globalAlpha = 0.5
  ctx.setLineDash([2, 4])
  ctx.beginPath()
  ctx.moveTo(0, y(0))
  ctx.lineTo(width, y(0))
  ctx.stroke()
  ctx.setLineDash([])

  const tone = (net: number) => (net > 0 ? colors.up : net < 0 ? colors.down : colors.text)
  const stroke = (i: number, color: string, alpha: number, size: number, glow = 0) => {
    const line = lines[i]
    if (!line) return
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.lineWidth = size
    ctx.shadowColor = color
    ctx.shadowBlur = glow * dpr
    ctx.beginPath()
    line.forEach((v, k) => ctx.lineTo(xs[k]!, v))
    ctx.stroke()
    ctx.shadowBlur = 0
  }
  const { at, base, paths, values: numbers } = open
  paths.forEach((path, i) => path && i !== base && i !== at && stroke(i, tone(path.net), at === null ? 0.5 : 0.24, 1))
  stroke(base, colors.text, at === null || at === base ? 1 : 0.6, at === null || at === base ? 2 : 1.25)
  const lit = at !== null && at !== base ? paths[at] : null
  if (lit) stroke(at!, tone(lit.net), 1, 2.25, 10)

  // 亮着的那条路上，每一笔在哪儿平的、赚了还是亏了。
  const shown = at ?? base
  const walked = lines[shown]
  const times = indexes.map((i) => bars[i]!.time)
  ctx.globalAlpha = 1
  for (const { exitTime, pnl } of paths[shown]?.result.trades ?? []) {
    if (!walked || exitTime === null || exitTime < times[0]! || exitTime > times.at(-1)!) continue
    const column = times.findLastIndex((time) => time <= exitTime)
    ctx.beginPath()
    ctx.arc(xs[column]!, walked[column]!, 4, 0, Math.PI * 2)
    ctx.fillStyle = tone(pnl)
    ctx.strokeStyle = colors.background
    ctx.lineWidth = 2
    ctx.fill()
    ctx.stroke()
  }

  // 每条线的尾巴上写它是几；挤在一起的让给正指着的、现在的、最好和最差的。
  const nets = paths.flatMap((path, i) => (path ? [{ i, net: path.net }] : [])).sort((a, b) => b.net - a.net)
  const named = [at, base, nets[0]?.i, nets.at(-1)?.i, ...nets.map(({ i }) => i)]
  const taken: number[] = []
  const last = Math.min(width - 8, (xs.at(-1) ?? 0) + 8)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  for (const i of new Set(named)) {
    const line = i === null || i === undefined ? null : lines[i]
    const path = i === null || i === undefined ? null : paths[i]
    if (!line || !path || i === null || i === undefined) continue
    const mark = Math.min(height - 12, Math.max(12, line.at(-1)!))
    if (taken.some((used) => Math.abs(used - mark) < 16)) continue
    taken.push(mark)
    const strong = i === at || i === base
    ctx.font = `${strong ? 600 : 400} ${strong ? 13 : 11}px ${family}`
    const text = strong ? `${numbers[i]}   ${signed(path.net)}` : String(numbers[i])
    const size = ctx.measureText(text).width
    const right = Math.min(width - 8, last + size)
    ctx.globalAlpha = 0.85
    ctx.fillStyle = colors.background
    ctx.fillRect(right - size - 4, mark - 8, size + 8, 16)
    ctx.globalAlpha = strong ? 1 : 0.7
    ctx.fillStyle = i === base ? colors.text : tone(path.net)
    ctx.fillText(text, right, mark)
  }
  ctx.restore()
  return { view: { xs, lines, width, height }, moving }
}
