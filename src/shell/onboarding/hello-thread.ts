// SPDX-License-Identifier: AGPL-3.0-only

// 开场：一笔写出 hello，笔迹被线头牵走，落成右边图表此刻的真实走势，再从线上长出 K 线。
// 字形是自己画的单线骨架（字高 100 一格），不来自任何字体。

import { scheduleAnimationFrame } from '../../time/ui-clock'

export type Point = readonly [number, number]

const SKELETON: readonly Point[] = [
  [-96, 4],
  [-44, -12],
  [6, -76],
  [40, -166],
  [47, -226],
  [31, -247],
  [13, -216],
  [5, -120],
  [0, -6],
  [9, -46],
  [31, -89],
  [54, -101],
  [68, -79],
  [66, -34],
  [78, -3],
  [102, -8],
  [132, -38],
  [154, -76],
  [146, -102],
  [122, -92],
  [108, -54],
  [118, -12],
  [146, -1],
  [176, -24],
  [206, -92],
  [230, -186],
  [228, -240],
  [210, -242],
  [197, -196],
  [190, -96],
  [196, -18],
  [214, 0],
  [240, -20],
  [270, -92],
  [294, -186],
  [292, -240],
  [274, -242],
  [261, -196],
  [254, -96],
  [260, -18],
  [280, 0],
  [306, -18],
  [326, -54],
  [344, -90],
  [336, -101],
  [316, -80],
  [310, -40],
  [326, -5],
  [356, -3],
  [381, -36],
  [382, -76],
  [362, -101],
  [338, -97],
  [341, -79],
  [372, -72],
  [418, -82],
  [476, -92],
]
const SLANT = 0.16
const STEP = 1.5
/** 笔迹与走势都用这么多段，一段对一段。 */
const SEGMENTS = 900

const LEAD_MS = 120
const CALM_FRAME_MS = 26
const CALM_FRAMES = 14
/** 最多等这么久，电脑一直忙也照样开写。 */
const HOLD_PEN_MS = 2600
const WRITE_MS = 2500
const HOLD_MS = 650
const UNWIND_MS = 1700
const BLOOM_MS = 620
const BLOOM_STAGGER = 0.55
/** 走势还没到：再等这么久就不等了。 */
const CHART_WAIT_MS = 1500
/** 点一下或按键：剩下的写字和停顿按这个倍数走完，后半段两倍。 */
const HURRY = 6

const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
/** 抽线：起得稳，中段快，落得慢。 */
const pull = (t: number) => (t < 0.38 ? 1.9 * t * t * (1 + t * 0.9) : 1 - 0.632 * ((1 - t) / 0.62) ** 2.6)
const out = (t: number) => 1 - (1 - t) ** 4

/** 向心 Catmull-Rom：过每个点，急弯处不打结。 */
function spline(points: readonly Point[]): Point[] {
  const first = points[0]!
  const last = points.at(-1)!
  const second = points[1]!
  const beforeLast = points.at(-2)!
  const all: Point[] = [
    [2 * first[0] - second[0], 2 * first[1] - second[1]],
    ...points,
    [2 * last[0] - beforeLast[0], 2 * last[1] - beforeLast[1]],
  ]
  const line: Point[] = []
  for (let i = 1; i < all.length - 2; i++) {
    const p = [all[i - 1]!, all[i]!, all[i + 1]!, all[i + 2]!] as const
    const t = [0, 0, 0, 0]
    for (let k = 1; k < 4; k++) t[k] = t[k - 1]! + Math.sqrt(distance(p[k - 1]!, p[k]!))
    const blend = (a: Point, b: Point, from: number, to: number, x: number): Point => [
      mix(a[0], b[0], (x - from) / (to - from)),
      mix(a[1], b[1], (x - from) / (to - from)),
    ]
    for (let j = 0; j < 32; j++) {
      const x = mix(t[1]!, t[2]!, j / 32)
      const a = blend(p[0], p[1], t[0]!, t[1]!, x)
      const b = blend(p[1], p[2], t[1]!, t[2]!, x)
      const c = blend(p[2], p[3], t[2]!, t[3]!, x)
      line.push(blend(blend(a, b, t[0]!, t[2]!, x), blend(b, c, t[1]!, t[3]!, x), t[1]!, t[2]!, x))
    }
  }
  line.push(last)
  return line
}

/** 沿线等距取 count + 1 个点，首尾不动。 */
export function resample(line: readonly Point[], count: number): Point[] {
  const at = [0]
  for (let i = 1; i < line.length; i++) at.push(at[i - 1]! + distance(line[i - 1]!, line[i]!))
  const total = at.at(-1)!
  const points: Point[] = []
  let i = 1
  for (let k = 0; k <= count; k++) {
    const want = (total * k) / count
    while (i < line.length - 1 && at[i]! < want) i++
    const span = at[i]! - at[i - 1]! || 1
    const t = clamp((want - at[i - 1]!) / span)
    points.push([mix(line[i - 1]![0], line[i]![0], t), mix(line[i - 1]![1], line[i]![1], t)])
  }
  return points
}

const smooth = (line: readonly Point[], radius: number): Point[] =>
  line.map((point, i) => {
    const r = Math.min(radius, i, line.length - 1 - i)
    if (r === 0) return point
    let x = 0
    let y = 0
    for (let d = -r; d <= r; d++) {
      x += line[i + d]![0]
      y += line[i + d]![1]
    }
    return [x / (2 * r + 1), y / (2 * r + 1)]
  })

/** hello 的骨架，按宽度摆在屏幕正中。 */
export function helloLine(width: number, centerX: number, centerY: number): Point[] {
  const raw = spline(SKELETON).map(([x, y]): Point => [x - y * SLANT, y])
  const length = raw.reduce((sum, point, i) => (i ? sum + distance(raw[i - 1]!, point) : 0), 0)
  let line = resample(raw, Math.round(length / STEP))
  for (let round = 0; round < 3; round++) line = smooth(line, 6)
  const xs = line.map((p) => p[0])
  const left = Math.min(...xs)
  const scale = width / (Math.max(...xs) - left)
  return resample(
    line.map(([x, y]): Point => [centerX + (x - left) * scale - width / 2, centerY + (y + 123) * scale]),
    SEGMENTS,
  )
}

/** 笔迹从 head 往右抽走：每一点都沿线自己的路走，任何一刻都是一段干净的曲线。 */
export type Route = { points: Point[]; at: number[]; total: number }

export const routeOf = (points: Point[]): Route => {
  const at = [0]
  for (let i = 1; i < points.length; i++) at.push(at[i - 1]! + distance(points[i - 1]!, points[i]!))
  return { points, at, total: at.at(-1)! }
}

/** 三次贝塞尔，取 count 段。 */
export const curve = (a: Point, b: Point, c: Point, d: Point, count: number): Point[] =>
  Array.from({ length: count }, (_, i) => {
    const t = (i + 1) / count
    const u = 1 - t
    const axis = (k: 0 | 1) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]
    return [axis(0), axis(1)]
  })

/**
 * 从字尾到图表左端的那一甩：先顺着笔势往右出去，绕上去折回左边，再从左端平着进走势。
 * 两头都跟相邻线段同向，接得上。
 */
export function flourish(tail: Point, entry: Point, width: number, height: number): Point[] {
  const top: Point = [(tail[0] + entry[0]) / 2 + width * 0.06, Math.min(tail[1], entry[1]) - height * 0.27]
  const reach = width * 0.24
  return [
    ...curve(tail, [tail[0] + reach, tail[1] - height * 0.03], [top[0] + reach * 1.35, top[1]], top, 90),
    ...curve(top, [top[0] - reach * 1.35, top[1]], [entry[0] - reach, entry[1]], entry, 90),
  ]
}

/** 路上从 from 到 to（都是弧长）的那一段。 */
export function between(route: Route, from: number, to: number): Point[] {
  const a = Math.max(0, from)
  const b = Math.min(route.total, to)
  if (b <= a) return []
  const point = (want: number): Point => {
    let low = 1
    let high = route.at.length - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (route.at[mid]! < want) low = mid + 1
      else high = mid
    }
    const t = (want - route.at[low - 1]!) / (route.at[low]! - route.at[low - 1]! || 1)
    return [
      mix(route.points[low - 1]![0], route.points[low]![0], t),
      mix(route.points[low - 1]![1], route.points[low]![1], t),
    ]
  }
  return [point(a), ...route.points.filter((_, i) => route.at[i]! > a && route.at[i]! < b), point(b)]
}

/** 一列 K 线像素：屏幕上的 x、上下沿和颜色。 */
export type Column = { x: number; width: number; top: number; bottom: number; color: string }

/** 从图表画布上读出此刻的 K 线，一列像素一条；没画出来返回空。 */
export function candleColumns(chart: HTMLCanvasElement): Column[] {
  const at = chart.getBoundingClientRect()
  const context = chart.getContext('2d')
  if (!context || at.width === 0 || chart.width === 0) return []
  const { data, width, height } = context.getImageData(0, 0, chart.width, chart.height)
  const ratio = width / at.width
  const scale = chart.offsetWidth > 0 ? at.width / chart.offsetWidth : 1
  const right = Math.min(width - 70 * scale * ratio, (window.innerWidth - at.left) * ratio)
  const top = Math.round(60 * scale * ratio)
  const bottom = Math.round(height - 90 * scale * ratio)
  const columns: Column[] = []
  for (let x = 0; x < right; x++) {
    let best: { from: number; to: number; i: number } | null = null
    let from = -1
    for (let y = top; y <= bottom; y++) {
      const i = (y * width + x) * 4
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
      const on = y < bottom && Math.max(r, g, b) - Math.min(r, g, b) > 80
      if (on && from < 0) from = y
      if (!on && from >= 0) {
        if (!best || y - from > best.to - best.from) best = { from, to: y, i: (((from + y) >> 1) * width + x) * 4 }
        from = -1
      }
    }
    // 现价线只有一两个像素高，不是 K 线。
    if (!best || best.to - best.from <= 3) continue
    columns.push({
      x: at.left + x / ratio,
      width: 1 / ratio,
      top: at.top + best.from / ratio,
      bottom: at.top + best.to / ratio,
      color: `rgb(${data[best.i]} ${data[best.i + 1]} ${data[best.i + 2]})`,
    })
  }
  return columns.length > 40 ? columns : []
}

const middle = (column: Column) => (column.top + column.bottom) / 2

/** 走势线：穿过每根 K 线的中间。 */
export const priceLine = (columns: readonly Column[]): Point[] =>
  resample(
    smooth(
      columns.map((column): Point => [column.x, middle(column)]),
      4,
    ),
    SEGMENTS,
  )

/** 写字的快慢：弯处慢、直处快，头尾收着。返回每一点写到时的进度（0 到 1）。 */
export function penTimes(line: readonly Point[]): number[] {
  const times = [0]
  const count = line.length - 1
  const heading = (i: number) => Math.atan2(line[i + 1]![1] - line[i]![1], line[i + 1]![0] - line[i]![0])
  for (let i = 0; i < count; i++) {
    const from = Math.max(0, i - 6)
    const to = Math.min(count - 1, i + 6)
    const turn = heading(to) - heading(from)
    const bend = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))
    const ends = 1 + 1.6 * Math.exp(-i / 25) + 1.2 * Math.exp(-(count - i) / 30)
    times.push(times[i]! + distance(line[i]!, line[i + 1]!) * (1 + 1.1 * Math.min(bend, 1.6)) * ends)
  }
  const total = times.at(-1)!
  return times.map((time) => time / total)
}

const INK = '#f5f2ec'
/** 写完以后沿笔迹走一遍的那道光：锦鲤的橙与金。 */
export const light = (k: number) => `rgb(255 ${Math.round(mix(194, 96, k))} ${Math.round(mix(75, 62, k))})`

export type Play = { hurry: () => void; stop: () => void }

/** 播整段开场。chart 每次现取（图表可能还没画好）；reveal 在线落到图表上、K 线开始长的那一刻叫；ask 在该出第一问时叫；done 在全部结束时叫。 */
export function playHello(
  canvas: HTMLCanvasElement,
  chart: () => HTMLCanvasElement | null,
  reveal: () => void,
  ask: () => void,
  done: () => void,
): Play {
  const context = canvas.getContext('2d')
  if (!context) {
    reveal()
    ask()
    done()
    return { hurry: () => undefined, stop: () => undefined }
  }
  const view = { width: window.innerWidth, height: window.innerHeight }
  const ratio = window.devicePixelRatio || 1
  canvas.width = view.width * ratio
  canvas.height = view.height * ratio
  context.scale(ratio, ratio)
  context.lineCap = 'round'
  context.lineJoin = 'round'

  const word = helloLine(Math.min(view.width * 0.42, 760), view.width / 2, view.height / 2)
  const times = penTimes(word)
  const thick = Math.min(view.width * 0.0062, 11)

  let columns: Column[] = []
  let route: Route | null = null
  let wordLength = 0
  let priceLength = 0
  let clock = 0
  let calm = 0
  let held = 0
  let looked = 0
  let drawn = false
  let writing = false
  let rate = 1
  let last = 0
  let waited = 0
  let unwound = -1
  let revealed = false
  let asked = false
  let cancel = () => {}

  const stroke = (line: readonly Point[], first: number, end: number, width: number, color: string) => {
    if (end <= first) return
    context.beginPath()
    context.moveTo(line[first]![0], line[first]![1])
    for (let i = first + 1; i <= end; i++) context.lineTo(line[i]![0], line[i]![1])
    context.lineWidth = width
    context.strokeStyle = color
    context.stroke()
  }

  const write = (time: number) => {
    const t = clamp((time - LEAD_MS) / WRITE_MS)
    if (t <= 0) return
    let end = times.findIndex((at) => at >= t)
    if (end < 0) end = word.length - 1
    stroke(word, 0, end, thick, INK)
    // 光沿笔迹走一遍，写到八成时出发。
    const glow = (time - LEAD_MS - WRITE_MS * 0.8) / 1100
    if (glow > 0 && glow < 1.4) {
      const reach = 300
      const head = glow * (SEGMENTS + reach)
      for (let i = Math.max(1, Math.ceil(head - reach)); i < Math.min(end, head); i += 3) {
        const near = Math.sin((Math.PI * (head - i)) / reach)
        context.globalAlpha = near * near
        stroke(word, i - 1, Math.min(i + 3, end), thick, light((head - i) / reach))
      }
      context.globalAlpha = 1
    }
  }

  const bloom = (t: number) => {
    const left = columns[0]!.x
    const span = columns.at(-1)!.x - left || 1
    for (const column of columns) {
      const k = out(clamp((t - ((column.x - left) / span) * BLOOM_STAGGER) / (1 - BLOOM_STAGGER)))
      if (k === 0) continue
      const y = middle(column)
      context.fillStyle = column.color
      context.fillRect(column.x, mix(y, column.top, k), column.width, (column.bottom - column.top) * k)
    }
  }

  const draw = (now: number) => {
    const delta = last ? Math.min(now - last, 50) : 0
    last = now
    if (!writing) {
      // 工作台还在底下装：它占着主线程时落笔会一顿一顿，等连着几帧都稳了再写。
      if (!drawn && held >= looked) {
        looked = held + 200
        const source = chart()
        drawn = !!source && candleColumns(source).length > 0
      }
      calm = drawn && delta < CALM_FRAME_MS ? calm + 1 : 0
      held += delta
      writing = calm >= CALM_FRAMES || held > HOLD_PEN_MS
      cancel = scheduleAnimationFrame(draw)
      return
    }
    clock += delta * (unwound < 0 ? rate : 1)
    context.clearRect(0, 0, view.width, view.height)
    const written = LEAD_MS + WRITE_MS + HOLD_MS
    if (unwound < 0) {
      write(clock)
      if (clock >= written) {
        const source = chart()
        columns = source ? candleColumns(source) : []
        if (columns.length) {
          const price = priceLine(columns)
          wordLength = routeOf(word).total
          priceLength = routeOf(price).total
          route = routeOf([...word, ...flourish(word.at(-1)!, price[0]!, view.width, view.height), ...price.slice(1)])
          unwound = 0
        } else if ((waited += delta) > CHART_WAIT_MS) {
          // 没有真行情就不画假的：字自己淡掉。
          if (!revealed) reveal()
          revealed = true
          canvas.style.opacity = '0'
          if (waited > CHART_WAIT_MS + 300) {
            ask()
            return done()
          }
        }
      }
    } else if (route) {
      unwound += rate > 1 ? delta * 2 : delta
      const t = clamp(unwound / UNWIND_MS)
      const grow = (unwound - UNWIND_MS * 0.9) / BLOOM_MS
      context.globalAlpha = 1 - clamp(grow * 1.3 - 0.1)
      // 线头先走，线尾后跟：中途拉长，收尾正好是整条走势。
      const line = between(
        route,
        pull(clamp(t * 1.16 - 0.16)) * (route.total - priceLength),
        mix(wordLength, route.total, pull(clamp(t * 1.1))),
      )
      if (line.length) stroke(line, 0, line.length - 1, mix(thick, 2, inOut(t)), INK)
      context.globalAlpha = 1
      if (grow > 0) {
        if (!revealed) reveal()
        revealed = true
        bloom(clamp(grow))
      }
      // 左边的问话跟着 K 线一起到，不等它长完。
      if (grow > 0.45 && !asked) {
        asked = true
        ask()
      }
      if (grow >= 1) return done()
    }
    cancel = scheduleAnimationFrame(draw)
  }
  cancel = scheduleAnimationFrame(draw)
  return { hurry: () => (rate = HURRY), stop: () => cancel() }
}
