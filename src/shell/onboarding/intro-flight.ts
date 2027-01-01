// SPDX-License-Identifier: AGPL-3.0-only

// 开场转场：锦鲤的像素格散开，飞到右边图表的位置拼成真 K 线。目标位直接从图表画布上取色，拼好就与真图重合。

import { scheduleAnimationFrame } from '../../time/ui-clock'

export type Dot = { x: number; y: number; color: string }

const CELL = 5
const FLIGHT_MS = 900

const hex = (r: number, g: number, b: number) => `rgb(${r} ${g} ${b})`

/** 按格子读一块画布；at 是这块画布在屏幕上的框，region 是只取其中哪一段（屏幕坐标）。 */
function sample(
  canvas: HTMLCanvasElement,
  region: { left: number; right: number; top: number; bottom: number },
  keep: (r: number, g: number, b: number, a: number) => boolean,
): Dot[] {
  const at = canvas.getBoundingClientRect()
  const context = canvas.getContext('2d')
  if (!context || at.width === 0 || canvas.width === 0) return []
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const ratio = canvas.width / at.width
  const dots: Dot[] = []
  for (let x = Math.max(at.left, region.left); x < Math.min(at.right, region.right); x += CELL) {
    for (let y = Math.max(at.top, region.top); y < Math.min(at.bottom, region.bottom); y += CELL) {
      // 一格里找一个算数的像素：影线只有一个像素宽，只看格心会漏。
      for (let dx = 0; dx < CELL; dx++) {
        const px = Math.floor((x + dx - at.left) * ratio)
        const py = Math.floor((y + CELL / 2 - at.top) * ratio)
        const i = (py * canvas.width + px) * 4
        const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!]
        if (!keep(r, g, b, a)) continue
        dots.push({ x, y, color: hex(r, g, b) })
        break
      }
    }
  }
  return dots
}

export const koiDots = (canvas: HTMLCanvasElement) =>
  sample(
    canvas,
    { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight },
    (r, g, b, a) => a > 90 && r + g + b > 150,
  )

/** 图表画布右段（约 40 根）里有颜色的像素，就是当前真实 K 线。没画出来返回空。 */
export function candleDots(chart: HTMLCanvasElement): Dot[] {
  const at = chart.getBoundingClientRect()
  const scale = chart.offsetWidth > 0 ? at.width / chart.offsetWidth : 1
  const right = Math.min(at.right - 70 * scale, window.innerWidth)
  const dots = sample(
    chart,
    { left: right - 320 * scale, right, top: at.top + 60 * scale, bottom: at.bottom - 90 * scale },
    (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) > 80,
  )
  return dots.length > 40 ? dots : []
}

const ease = (t: number) => 1 - (1 - t) ** 3

/** 把 from 飞成 to，按目标的 x 依次出发；返回取消函数。 */
export function fly(canvas: HTMLCanvasElement, from: Dot[], to: Dot[], done: () => void): () => void {
  const context = canvas.getContext('2d')
  const ratio = window.devicePixelRatio || 1
  canvas.width = window.innerWidth * ratio
  canvas.height = window.innerHeight * ratio
  if (!context || from.length === 0) {
    done()
    return () => undefined
  }
  context.scale(ratio, ratio)
  const sources = [...from].sort((a, b) => a.x - b.x)
  const targets = [...to].sort((a, b) => a.x - b.x)
  const count = Math.max(sources.length, targets.length)
  const left = targets[0]!.x
  const span = targets[targets.length - 1]!.x - left || 1
  const pairs = Array.from({ length: count }, (_, i) => {
    const source = sources[Math.floor((i * sources.length) / count)]!
    const target = targets[Math.floor((i * targets.length) / count)]!
    return { source, target, delay: ((target.x - left) / span) * 0.4 }
  })
  let cancel = () => {}
  let start = 0
  const draw = (now: number) => {
    start ||= now
    const t = Math.min((now - start) / FLIGHT_MS, 1)
    context.clearRect(0, 0, window.innerWidth, window.innerHeight)
    for (const { source, target, delay } of pairs) {
      const k = ease(Math.min(Math.max((t - delay) / 0.6, 0), 1))
      context.fillStyle = k < 0.5 ? source.color : target.color
      context.fillRect(source.x + (target.x - source.x) * k, source.y + (target.y - source.y) * k, CELL - 1, CELL - 1)
    }
    if (t < 1) cancel = scheduleAnimationFrame(draw)
    else done()
  }
  cancel = scheduleAnimationFrame(draw)
  return () => cancel()
}
