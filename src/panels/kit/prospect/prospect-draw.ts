// SPDX-License-Identifier: AGPL-3.0-only
import type { Futures, Outlook, Past } from './prospect-model'

// 一张图两层：上面是累计盈亏，回测走到「现在」，往右散成许多种未来；下面是每天最深亏到哪，
// 亏损上限那条线横在上面。每个量都朝目标值靠过去，拖着走随时能打断。

const DAY_MS = 86_400_000
const GUTTER = 72
const TOP = 12
const STRIP = 0.3
const GAP = 18
const SHOWN_PATHS = 260
const PAST_DAYS = 18
const DOT_PATHS = 48

export type Palette = { down: string; mark: string; ink: string; muted: string; line: string; font: string }
export type Box = { width: number; height: number }
export type Scene = {
  past: Past
  days: readonly { time: number; low: number }[]
  futures: Futures | null
  outlook: Outlook | null
  quantity: number
  limit: number
  /** 拖着的时候坐标不动，松手再重新铺满。 */
  held: boolean
  words: { now: string; end: string }
}

export type Live = {
  reveal: number
  quantity: number
  limit: number
  low: number
  high: number
  deep: number
  stop: Float32Array
  bands: Float64Array[]
}

export const plotOf = ({ width, height }: Box, past: Past, horizon: number) => {
  const shown = Math.min(PAST_DAYS, (past.to - past.from) / DAY_MS)
  const right = width - GUTTER
  const split = Math.round(height * (1 - STRIP))
  const day = right / (shown + horizon)
  return { shown, right, split, day, now: shown * day, stripTop: split + GAP, bottom: height - 6 }
}

function frame(scene: Scene) {
  const { outlook, past, quantity, futures, limit } = scene
  let low = 0
  let high = 0
  const take = (value: number) => {
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  let total = 0
  for (let index = past.steps.length - 1; index >= 0; index -= 1) {
    const step = past.steps[index]!
    if (step.time < past.to - PAST_DAYS * DAY_MS) break
    take(-total * quantity)
    total += step.pnl
  }
  take(-total * quantity)
  if (outlook) {
    outlook.bands[0]!.forEach(take)
    outlook.bands[4]!.forEach(take)
  }
  const pad = (high - low || 1) * 0.06
  let deep = limit * 1.3
  for (const day of scene.days) deep = Math.max(deep, -day.low * quantity * 1.1)
  if (futures) {
    const lows: number[] = []
    for (let path = 0; path < Math.min(DOT_PATHS, futures.paths); path += 1)
      for (let day = 0; day < futures.days; day += 1) lows.push(-futures.lows[path * futures.days + day]! * quantity)
    lows.sort((a, b) => a - b)
    deep = Math.max(deep, lows[Math.floor(lows.length * 0.995)]!)
  }
  return { low: low - pad, high: high + pad, deep: deep || 1 }
}

export function startLive(scene: Scene): Live {
  const days = scene.futures?.days ?? 0
  return {
    reveal: 0,
    quantity: scene.quantity,
    limit: scene.limit,
    ...frame(scene),
    stop: Float32Array.from(scene.outlook?.stopped ?? []),
    bands: scene.outlook?.bands.map((band) => band.slice()) ?? Array.from({ length: 5 }, () => new Float64Array(days)),
  }
}

/** 走一帧，返回还要不要接着动。 */
export function stepLive(live: Live, scene: Scene, dt: number): boolean {
  const pull = 1 - Math.exp(-dt / 70)
  let moving = false
  const ease = (from: number, to: number, size: number) => {
    const next = from + (to - from) * pull
    if (Math.abs(to - next) < size * 1e-3) return to
    moving = true
    return next
  }
  if (live.reveal < 1) {
    live.reveal = Math.min(1, live.reveal + dt / 900)
    moving = true
  }
  live.quantity = ease(live.quantity, scene.quantity, Math.abs(scene.quantity) || 1)
  live.limit = scene.held ? scene.limit : ease(live.limit, scene.limit, scene.limit || 1)
  if (!scene.held) {
    const next = frame(scene)
    const size = next.high - next.low
    live.low = ease(live.low, next.low, size)
    live.high = ease(live.high, next.high, size)
    live.deep = ease(live.deep, next.deep, next.deep)
  }
  const { outlook } = scene
  if (outlook) {
    const size = live.high - live.low
    for (let path = 0; path < Math.min(SHOWN_PATHS, live.stop.length); path += 1)
      live.stop[path] = ease(live.stop[path]!, outlook.stopped[path]!, 30)
    live.bands.forEach((band, index) => {
      const goal = outlook.bands[index]!
      for (let day = 0; day < band.length; day += 1) band[day] = ease(band[day]!, goal[day]!, size)
    })
  }
  return moving
}

export const limitAt = (box: Box, live: Live, y: number) => {
  const top = Math.round(box.height * (1 - STRIP)) + GAP
  return (Math.max(0, y - top) / (box.height - 6 - top)) * live.deep
}

export const limitY = (box: Box, live: Live) => {
  const top = Math.round(box.height * (1 - STRIP)) + GAP
  return top + Math.min(1, live.limit / live.deep) * (box.height - 6 - top)
}

const out = (x: number) => 1 - (1 - x) ** 3

export function draw(ctx: CanvasRenderingContext2D, box: Box, live: Live, scene: Scene, palette: Palette) {
  const { past, futures } = scene
  const horizon = futures?.days ?? 30
  const plot = plotOf(box, past, horizon)
  const y = (value: number) => TOP + ((live.high - value) / (live.high - live.low)) * (plot.split - TOP)
  const deepY = (value: number) => plot.stripTop + Math.min(1, value / live.deep) * (plot.bottom - plot.stripTop)
  const x = (day: number) => plot.now + day * plot.day
  const grown = out(live.reveal) * horizon
  ctx.clearRect(0, 0, box.width, box.height)
  ctx.font = palette.font
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  ctx.strokeStyle = palette.line
  ctx.lineWidth = 1
  for (const level of [y(0), plot.stripTop]) {
    ctx.beginPath()
    ctx.moveTo(0, Math.round(level) + 0.5)
    ctx.lineTo(plot.right, Math.round(level) + 0.5)
    ctx.stroke()
  }

  if (futures && scene.outlook) {
    fan(ctx, live, palette, x, y, grown)
    paths(ctx, live, futures, palette, x, y, grown)
    middle(ctx, live.bands[2]!, palette, x, y, grown)
    dots(ctx, live, futures, palette, x, deepY, grown)
  }

  // 回测：接到「现在」正好是零，右边都是从现在起多赚或多亏的。
  ctx.beginPath()
  ctx.strokeStyle = palette.ink
  ctx.lineWidth = 1.75
  let total = 0
  ctx.moveTo(plot.now, y(0))
  for (let index = past.steps.length - 1; index >= 0; index -= 1) {
    const step = past.steps[index]!
    const at = x((step.time - past.to) / DAY_MS)
    ctx.lineTo(at, y(-total * live.quantity))
    if (at < 0) break
    total += step.pnl
    ctx.lineTo(at, y(-total * live.quantity))
  }
  ctx.stroke()

  const bar = Math.max(2, Math.min(7, plot.day * 0.42))
  for (const day of scene.days) {
    const at = x((day.time - past.to) / DAY_MS)
    if (at < 0 || day.low === 0) continue
    const depth = -day.low * live.quantity
    ctx.fillStyle = depth >= live.limit ? palette.down : palette.muted
    ctx.fillRect(Math.round(at - bar / 2), plot.stripTop, bar, deepY(depth) - plot.stripTop)
  }

  ctx.strokeStyle = palette.mark
  ctx.lineWidth = 1.5
  const line = Math.round(deepY(live.limit)) + 0.5
  ctx.beginPath()
  ctx.moveTo(0, line)
  ctx.lineTo(plot.right, line)
  ctx.stroke()

  labels(ctx, box, live, scene, palette, x, y, plot)
}

type Place = (value: number) => number

function fan(ctx: CanvasRenderingContext2D, live: Live, palette: Palette, x: Place, y: Place, grown: number) {
  ctx.fillStyle = palette.ink
  for (const [low, high, alpha] of [
    [0, 4, 0.05],
    [1, 3, 0.07],
  ] as const) {
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.moveTo(x(0), y(0))
    const upper = live.bands[high]!
    const lower = live.bands[low]!
    const last = Math.min(upper.length, Math.floor(grown))
    for (let day = 0; day < last; day += 1) ctx.lineTo(x(day + 1), y(upper[day]!))
    for (let day = last - 1; day >= 0; day -= 1) ctx.lineTo(x(day + 1), y(lower[day]!))
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function paths(
  ctx: CanvasRenderingContext2D,
  live: Live,
  futures: Futures,
  palette: Palette,
  x: Place,
  y: Place,
  grown: number,
) {
  const { days } = futures
  const ends: [number, number][] = []
  for (const halted of [false, true]) {
    ctx.beginPath()
    for (let path = 0; path < Math.min(SHOWN_PATHS, futures.paths); path += 1) {
      const stop = live.stop[path]!
      if (stop < days - 0.01 !== halted) continue
      const until = Math.min(grown, stop)
      ctx.moveTo(x(0), y(0))
      const net = (day: number) => futures.totals[path * days + day]! * live.quantity
      let value = 0
      for (let day = 0; day < Math.floor(until); day += 1) {
        value = net(day)
        ctx.lineTo(x(day + 1), y(value))
      }
      if (halted && grown >= stop) {
        // 最后一天直直掉下去就断：至少到上限，仓位没平、当天亏得更多的掉到更深。
        const drop = Math.min(value - live.limit, net(Math.min(days - 1, Math.round(stop))))
        ctx.lineTo(x(until + 0.5), y(drop))
        ends.push([x(until + 0.5), y(drop)])
      }
    }
    ctx.strokeStyle = halted ? palette.down : palette.ink
    ctx.globalAlpha = halted ? 0.24 : 0.09
    ctx.lineWidth = 1
    ctx.stroke()
  }
  ctx.globalAlpha = 0.9
  ctx.fillStyle = palette.down
  for (const [left, top] of ends) ctx.fillRect(left - 1.5, top - 1.5, 3, 3)
  ctx.globalAlpha = 1
}

function middle(
  ctx: CanvasRenderingContext2D,
  band: Float64Array,
  palette: Palette,
  x: Place,
  y: Place,
  grown: number,
) {
  ctx.beginPath()
  ctx.moveTo(x(0), y(0))
  for (let day = 0; day < Math.min(band.length, grown); day += 1) ctx.lineTo(x(day + 1), y(band[day]!))
  ctx.strokeStyle = palette.ink
  ctx.setLineDash([5, 4])
  ctx.lineWidth = 1.75
  ctx.stroke()
  ctx.setLineDash([])
}

function dots(
  ctx: CanvasRenderingContext2D,
  live: Live,
  futures: Futures,
  palette: Palette,
  x: Place,
  deepY: Place,
  grown: number,
) {
  for (let path = 0; path < Math.min(DOT_PATHS, futures.paths); path += 1) {
    for (let day = 0; day < Math.min(futures.days, grown); day += 1) {
      const depth = -futures.lows[path * futures.days + day]! * live.quantity
      if (depth <= 0 || day > live.stop[path]! + 0.5) continue
      const over = depth >= live.limit
      ctx.fillStyle = over ? palette.down : palette.muted
      ctx.globalAlpha = over ? 0.95 : 0.4
      const size = over ? 3 : 2
      const spread = ((path * 0.618) % 1) * 0.7 + 0.15
      ctx.fillRect(x(day + spread) - size / 2, deepY(depth) - size / 2, size, size)
    }
  }
  ctx.globalAlpha = 1
}

function labels(
  ctx: CanvasRenderingContext2D,
  box: Box,
  live: Live,
  scene: Scene,
  palette: Palette,
  x: Place,
  y: Place,
  plot: ReturnType<typeof plotOf>,
) {
  ctx.strokeStyle = palette.line
  ctx.beginPath()
  ctx.moveTo(Math.round(plot.now) + 0.5, TOP)
  ctx.lineTo(Math.round(plot.now) + 0.5, plot.bottom)
  ctx.stroke()
  ctx.fillStyle = palette.muted
  ctx.textBaseline = 'middle'
  const between = plot.split + GAP / 2
  ctx.textAlign = plot.now < 24 ? 'left' : 'center'
  ctx.fillText(scene.words.now, plot.now, between)
  ctx.textAlign = 'right'
  ctx.fillText(scene.words.end, plot.right, between)
  if (!scene.outlook || live.reveal < 1) return
  ctx.textAlign = 'left'
  const taken: number[] = []
  for (const index of [2, 4, 0]) {
    const value = live.bands[index]!.at(-1)!
    const level = y(value)
    if (taken.some((other) => Math.abs(other - level) < 15)) continue
    taken.push(level)
    ctx.fillStyle = index === 2 ? palette.ink : palette.muted
    ctx.fillText(short(value), plot.right + 8, Math.max(TOP, level))
  }
}

export const short = (value: number) => {
  const size = Math.abs(value)
  const digits = size >= 1000 ? 0 : size >= 10 ? 1 : 2
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`
}
