// SPDX-License-Identifier: AGPL-3.0-only

// 开场那根线接着用：从一处连到另一处，光顺着线走；事情办成了，整根线收进目的地。

import { scheduleAnimationFrame } from '../../time/ui-clock'
import { between, candleColumns, curve, light, routeOf, type Point, type Route } from './hello-thread'

const DRAW_MS = 620
const LAND_MS = 520
const RING_MS = 560
const PULSE_MS = 1100
const PULSE_LENGTH = 150
/** 两头隔这么久重新量一次：面板会挪，逐帧量太贵。 */
const MEASURE_MS = 200

const clamp = (x: number) => Math.min(1, Math.max(0, x))
const out = (t: number) => 1 - (1 - t) ** 4

/** 两点之间的一条弧：水平离开起点，从上面落到终点。 */
export function arc(from: Point, to: Point): Point[] {
  const reach = Math.max(80, Math.abs(to[0] - from[0]) * 0.42)
  const side = to[0] >= from[0] ? 1 : -1
  const lift = Math.min(90, 24 + Math.abs(to[0] - from[0]) * 0.08)
  return [from, ...curve(from, [from[0] + side * reach, from[1]], [to[0] - side * reach * 0.7, to[1] - lift], to, 72)]
}

const middleOf = (element: Element | null, x = 0.5): Point | null => {
  const box = element?.getBoundingClientRect()
  return box && box.width > 0 ? [box.left + box.width * x, box.top + box.height / 2] : null
}

/** 一个元素的中点（x 是从左到右的比例）。 */
export const at = (find: () => Element | null, x?: number) => () => middleOf(find(), x)

/** 图上最后一根 K 线；读不出来就取图右侧中间。 */
export function lastCandle(find: () => HTMLCanvasElement | null): Point | null {
  const chart = find()
  const last = chart && candleColumns(chart).at(-1)
  return last ? [last.x, (last.top + last.bottom) / 2] : middleOf(chart, 0.86)
}

export type GuideLine = { land: (to?: Point | null) => void; stop: () => void }

export function guideLine(parent: HTMLElement, from: () => Point | null, to: () => Point | null): GuideLine {
  const canvas = document.createElement('canvas')
  canvas.className = 'kc-guide-line'
  canvas.setAttribute('aria-hidden', 'true')
  parent.append(canvas)
  const context = canvas.getContext('2d')
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  let size = ''
  let route: Route | null = null
  let end: Point | null = null
  let started = 0
  let landing = 0
  let measured = -Infinity
  let cancel = () => {}

  const stop = () => {
    cancel()
    canvas.remove()
  }

  const measure = (now: number) => {
    if (now - measured < MEASURE_MS) return
    measured = now
    const next = `${window.innerWidth}x${window.innerHeight}`
    if (next !== size) {
      size = next
      canvas.width = window.innerWidth * ratio
      canvas.height = window.innerHeight * ratio
    }
    const a = from()
    const b = end ?? to()
    route = a && b ? routeOf(arc(a, b)) : null
  }

  const path = (a: number, b: number) => {
    const line = route && context ? between(route, a, b) : []
    if (!context || line.length < 2) return
    context.beginPath()
    context.moveTo(line[0]![0], line[0]![1])
    for (const point of line) context.lineTo(point[0], point[1])
    context.stroke()
  }

  const draw = (now: number) => {
    if (!context) return stop()
    started ||= now
    measure(now)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, window.innerWidth, window.innerHeight)
    const gone = landing ? now - landing : 0
    if (gone > LAND_MS + RING_MS) return stop()
    if (route) {
      const head = route.total * out(clamp((now - started) / DRAW_MS))
      const tail = route.total * clamp(gone / LAND_MS) ** 2
      context.lineCap = 'round'
      context.lineWidth = 2
      context.strokeStyle = light(0.25)
      context.globalAlpha = 0.45
      path(tail, landing ? route.total : head)
      // 光一段一段往前送，越靠前越亮。
      const front = (((now - started) % PULSE_MS) / PULSE_MS) * (route.total + PULSE_LENGTH)
      context.lineWidth = 3
      for (let i = 0; i < 6; i++) {
        context.globalAlpha = (i + 1) / 6
        context.strokeStyle = light(1 - i / 6)
        const a = front - PULSE_LENGTH * (1 - i / 6)
        path(Math.max(tail, a), Math.min(landing ? route.total : head, a + PULSE_LENGTH / 6 + 1))
      }
      const ring = (gone - LAND_MS * 0.7) / RING_MS
      if (ring > 0 && ring < 1) {
        const [x, y] = route.points.at(-1)!
        context.globalAlpha = (1 - ring) ** 2
        context.strokeStyle = light(0)
        context.beginPath()
        context.arc(x, y, 5 + 34 * out(ring), 0, Math.PI * 2)
        context.stroke()
      }
      context.globalAlpha = 1
    }
    cancel = scheduleAnimationFrame(draw)
  }
  cancel = scheduleAnimationFrame(draw)

  return {
    land: (point) => {
      if (landing) return
      end = point ?? null
      measured = -Infinity
      landing = performance.now()
    },
    stop,
  }
}
