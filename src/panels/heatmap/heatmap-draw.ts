// SPDX-License-Identifier: AGPL-3.0-only
import { inkOn } from '../kit/paint/legible-ink'
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatTime } from '../../time/format'
import type { CvdPoint } from './heatmap-data'
import {
  CVD_MAX,
  CVD_SHARE,
  TIME_AXIS_HEIGHT,
  VOLUME_MAX,
  VOLUME_SHARE,
  type HeatmapColors,
  type LineNames,
  type VolumeMode,
} from './heatmap-view'
import type { VisibleWindow } from './heatmap-viewport'

// 热力图的文字层：Canvas2D，画在热力上面（热力、线、气泡在 GPU 上画，见 @katanaview/chart/gpu 的 HeatmapLayer，
// 画完拷进同一块画布）。画面照 ATAS Web（2026-10-07 在用户的 Chrome 里对照 ES 量的，见 #32 的对照记录）：
// - 「现在」线：黄色竖线。
// - 盘口条：贴着价格轴从右往左伸，卖在上、买在下；每档撑满整档高，档与档连成一片。
// - 成交量：底部一排细竖条，主动买、主动卖分开。
// - 十字线：虚线，坐标轴上显示价格与时间（到毫秒），没有提示框。
// - 坐标轴：等宽数字；时间一律到毫秒；卖一红底、买一绿底标签。
// 坐标轴区画实底，热力不进去，读数不受影响。线、条、标签都按设备像素对齐（175% 这类缩放下 1 像素的线不发虚）。
// 3D（规格 #58）：没有坐标轴区，价格与时间刻度投影到画面上标在地面边上（drawTicks3d），不标高度；买一卖一的红底、绿底标签
// 标在价格刻度那条边上（#72）；盘口条、成交量条、十字线不画。

const AXIS_PAD = 8
const MIN_PRICE_AXIS = 56
const LABEL_HEIGHT = 16
/** 价格刻度至少隔多少像素。 */
const PRICE_TICK_GAP = 24
/** 时间刻度至少隔多少像素（带毫秒的标签更长）。 */
const TIME_TICK_GAP = 120
/** 盘口条最长多少像素、占画面宽度的几成。 */
const DEPTH_MAX = 80
const DEPTH_SHARE = 0.08

/**
 * 时间轴怎么标。挂单：视图时间就是毫秒时间，刻度隔整数时长、标到毫秒（CLOCK_AXIS）。成交量场：视图时间是根序号 × 每根的单位，
 * 刻度隔整数根、标那一根的真实时间（volume-field-painter.ts 的 barAxis）。
 */
export type TimeAxis = {
  /** 刻度隔多少视图时间单位：unitsPerPx 是每像素多少单位（刻度至少隔 TIME_TICK_GAP 像素）。 */
  every(unitsPerPx: number): number
  /** 刻度上的字（every 是刻度间隔）；空串不标（那一刻没有数据）。 */
  label(at: number, every: number): string
  /** 十字线在时间轴上的字；空串不标。 */
  cursor(at: number): string
  /** 量标签多宽用的样字（3D 按它挑刻度间隔）。 */
  sample: string
}

export const CLOCK_AXIS: TimeAxis = {
  every: (msPerPx) => timeTickEvery(msPerPx),
  label: (time) => formatTime(time, true),
  cursor: (time) => formatTime(time, true),
  sample: formatTime(0, true),
}

/** 价格轴上另加的彩色标签（成交量场的 POC、价值区上下沿）：档、短名、底色。 */
export type AxisMark = { level: number; name?: string; fill: string }

export type DepthBar = { level: number; amount: number; side: 'bid' | 'ask' }
export type VolumeBar = { x: number; width: number; buy: number; sell: number; count: number }

/** 成交量细条区的高度。 */
const volumeHeight = (plotHeight: number) => Math.min(VOLUME_MAX, plotHeight * VOLUME_SHARE)

/** 一根量柱画成哪几块：占桶的哪一段（左半、右半、整桶）、数值、颜色。 */
export type VolumePart = { span: 'left' | 'right' | 'full'; value: number; color: string }

/**
 * 量柱模式（照 ATAS Heatmap 的 Volume indicator：Total / Asks / Bids / ticks）：
 * split 买卖各占半桶；total 买卖加总一根；buys / sells 只看主动买 / 主动卖；ticks 看笔数。
 * 单根的（total、ticks）默认灰色，按 delta 着色时买多于卖用买色、卖多于买用卖色、相等仍灰色；buys / sells 本来就是一种颜色，split 本来就分两色，不受它影响。
 */
export function volumeParts(
  bar: Pick<VolumeBar, 'buy' | 'sell' | 'count'>,
  mode: VolumeMode,
  byDelta: boolean,
  colors: Pick<HeatmapColors, 'buy' | 'sell' | 'muted'>,
): VolumePart[] {
  const single = (value: number): VolumePart[] => {
    const delta = bar.buy - bar.sell
    const color = byDelta && delta !== 0 ? (delta > 0 ? colors.buy : colors.sell) : colors.muted
    return [{ span: 'full', value, color }]
  }
  switch (mode) {
    case 'total':
      return single(bar.buy + bar.sell)
    case 'ticks':
      return single(bar.count)
    case 'buys':
      return [{ span: 'full', value: bar.buy, color: colors.buy }]
    case 'sells':
      return [{ span: 'full', value: bar.sell, color: colors.sell }]
    default:
      return [
        { span: 'left', value: bar.buy, color: colors.buy },
        { span: 'right', value: bar.sell, color: colors.sell },
      ]
  }
}

export type OverlayInput = {
  width: number
  height: number
  plotWidth: number
  plotHeight: number
  window: VisibleWindow
  /** 一档多少钱（最小变动价位 × 合并档位）。 */
  levelPrice: number
  decimals: number
  colors: HeatmapColors
  /** 坐标轴的字（等宽）。 */
  font: string
  /** 设备像素比：线与条按它对齐到整物理像素。 */
  ratio: number
  /** 「现在」线的时间；没数据是 null。 */
  now: number | null
  /** 价格轴上的买一、卖一标签（档）；不显示是 null。 */
  labels: { bid: number | null; ask: number | null } | null
  /** 价格线的短名（最新、买一、卖一）：标在价格轴标签的左边；不给就不标。 */
  names?: LineNames
  depth: readonly DepthBar[] | null
  volume: readonly VolumeBar[] | null
  volumeMode: VolumeMode
  volumeByDelta: boolean
  /** 最新成交价（价格，不是档）；不显示是 null。 */
  lastPrice: number | null
  /** CVD 条：窗口左边那一刻的累计值与之后每桶的累计值；不显示是 null。 */
  cvd: { base: number; points: readonly CvdPoint[] } | null
  crosshair: { x: number; y: number } | null
  /** 时间轴怎么标；不给是按毫秒时间（挂单）。 */
  timeAxis?: TimeAxis
  /** 价格轴上另加的标签；不给没有。 */
  marks?: readonly AxisMark[]
}

export type Ticks3dInput = {
  /** 画布大小（CSS 像素）；3D 的地面那一块就是这么大（x 时间、z 是负的档，见图表包的 heatmap-terrain）。 */
  width: number
  height: number
  window: VisibleWindow
  levelPrice: number
  decimals: number
  colors: HeatmapColors
  font: string
  /** 「现在」的时间：价格刻度沿它那条地面边；没数据是 null。 */
  now: number | null
  /** 场景里一点投到画面上哪（跟 GPU 那层同一个镜头）；在镜头后面给 null。 */
  project: (x: number, y: number, z: number) => readonly [number, number] | null
  /** 镜头、镜头看着的地面目标点在场景里的位置：时间刻度挑靠镜头的地面边；那条边投不进画面时退到目标点那条线上。 */
  eye: { x: number; z: number }
  target: { x: number; z: number }
  /** 买一、卖一标签（档），标在价格刻度那条边上；不显示是 null。 */
  labels: { bid: number | null; ask: number | null } | null
  /** 时间轴怎么标；不给是按毫秒时间（挂单）。 */
  timeAxis?: TimeAxis
  /** 价格线的短名：写在买一卖一标签里、价格前面；不给就只写价格。 */
  names?: LineNames
  /** 设备像素比：标签的底按它对齐到整物理像素。 */
  ratio: number
}

/** 3D 的刻度离投影点多远（CSS 像素）：价格标在时间往后的那边，时间标在下面。 */
const TICK_OFFSET_3D = 6
/** 3D 的刻度标签之间至少空几像素。 */
const TICK_PAD_3D = 4
/** 3D 的刻度字底下描一圈底色（CSS 像素宽），压在地形上也读得清。 */
const TICK_HALO = 3
/** 量刻度线投到画面上多挤：在线的两头各取全长的这么一小段。 */
const SPACING_SAMPLE = 0.01
/** 3D 的买一卖一标签：字两边各留多少（CSS 像素）。 */
const QUOTE_PAD = 4

/** 一个标签：字、锚点、对齐，占的框；fill 是带底色的标签（买一卖一）的底色。 */
type TickLabel = {
  text: string
  x: number
  y: number
  align: CanvasTextAlign
  baseline: CanvasTextBaseline
  box: readonly [number, number, number, number]
  fill?: string
}
/** 一条线上标出来的：刻度，连同这条线上的买一卖一标签（只有价格线有）。 */
type LinePlan = { ticks: TickLabel[]; quotes: TickLabel[] }

/**
 * 3D 的价格与时间刻度：刻度位置投到画面上，价格沿「现在」那条地面边（没有「现在」或它投不进画面时沿地面右边、再不行沿目标点那条线）、
 * 标在时间往后的那边；时间沿靠镜头的地面边（投不进画面时沿目标点那条线）、标在下面。不标高度。
 * 隔多少跟 2D 一样挑整数步长：按这条线投到画面上最挤的那头每档、每毫秒多少像素，以及线在画面上的走向
 * （竖着走要让开字高、横着走要让开字宽），整条同一个步长。投到镜头后面、出了画布、跟已经标的叠在一起的不标。
 * 字用正文色、描一圈底色：底下是地形，不是坐标轴的实底。
 * 买一卖一（#72）：跟 2D 价格轴上一样卖一红底、买一绿底、字用标签色，标在价格刻度那条边上那一档的位置、刻度那一边；
 * 先摆它们，叠上的普通刻度让开。两个标签叠在一起时照 TradingView 价格轴上的标签，在画面上上下推开到刚好挨着。
 */
export function drawTicks3d(g: Context2D, input: Ticks3dInput): void {
  const { width, height, window, colors } = input
  const axis = input.timeAxis ?? CLOCK_AXIS
  const snap = snapTo(input.ratio)
  const xOf = (time: number) => ((time - window.left) / (window.right - window.left)) * width
  const zOf = (level: number) => -((level - window.bottom) / (window.top - window.bottom)) * height
  const priceText = (level: number) => (level * input.levelPrice).toFixed(input.decimals)
  g.font = input.font
  const taken: TickLabel['box'][] = []
  const inside = ([left, top, w, h]: TickLabel['box']) =>
    left >= 0 && top >= 0 && left + w <= width && top + h <= height
  const free = (box: TickLabel['box']) => inside(box) && !taken.some((other) => overlaps(other, box))
  // 一条线挑几个候选位置，用第一个能标出两个以上刻度的（都不行就用标得最多的）。
  const choose = (candidates: readonly (() => LinePlan)[]) => {
    let best: LinePlan | null = null
    for (const plan of candidates) {
      const next = plan()
      if (!best || next.ticks.length > best.ticks.length) best = next
      if (best.ticks.length >= 2) break
    }
    const chosen = best ?? { ticks: [], quotes: [] }
    for (const label of [...chosen.quotes, ...chosen.ticks]) taken.push(label.box)
    return chosen
  }

  /** 价格线上某一档投到画面上哪、往哪边标（时间往后的那边：镜头从后面看时，屏幕上是往左）；投不上给 null。 */
  const anchorOf = (x: number, level: number) => {
    const point = input.project(x, 0, zOf(level))
    const later = input.project(x + 1, 0, zOf(level))
    if (!point || !later) return null
    const right = later[0] >= point[0]
    return { x: point[0] + (right ? TICK_OFFSET_3D : -TICK_OFFSET_3D), y: point[1], right }
  }
  const quoteLabels = (x: number): TickLabel[] => {
    const quotes: TickLabel[] = []
    for (const [level, fill, name] of [
      [input.labels?.ask, colors.ask, input.names?.ask],
      [input.labels?.bid, colors.bid, input.names?.bid],
    ] as const) {
      if (level == null || level < window.bottom || level > window.top) continue
      const anchor = anchorOf(x, level)
      if (!anchor) continue
      const text = name ? `${name} ${priceText(level)}` : priceText(level)
      const w = g.measureText(text).width + QUOTE_PAD * 2
      const left = anchor.right ? anchor.x : anchor.x - w
      quotes.push({
        text,
        x: left + QUOTE_PAD,
        y: anchor.y,
        align: 'left',
        baseline: 'middle',
        box: [left, anchor.y - LABEL_HEIGHT / 2, w, LABEL_HEIGHT],
        fill,
      })
    }
    const [a, b] = quotes
    if (a && b && overlaps(a.box, b.box)) {
      // 上下推开到刚好挨着：两个各挪重叠的一半，画面上靠上的往上、靠下的往下。
      const [upper, lower] = a.y <= b.y ? [a, b] : [b, a]
      const push = (LABEL_HEIGHT - (lower.y - upper.y)) / 2
      upper.y -= push
      lower.y += push
      for (const label of [upper, lower])
        label.box = [label.box[0], label.y - LABEL_HEIGHT / 2, label.box[2], LABEL_HEIGHT]
    }
    return quotes.filter((label) => inside(label.box))
  }

  const priceLine = (x: number) => (): LinePlan => {
    const at = (level: number) => input.project(x, 0, zOf(level))
    const spacing = spacingOf(at, window.bottom, window.top)
    if (!spacing) return { ticks: [], quotes: [] }
    const quotes = quoteLabels(x)
    const sample = g.measureText(priceText(window.top)).width
    const every = priceTickEvery((spacing.px * PRICE_TICK_GAP) / needed(spacing, sample))
    const ticks: TickLabel[] = []
    for (let level = Math.ceil(window.bottom / every) * every; level <= window.top; level += every) {
      const anchor = anchorOf(x, level)
      if (!anchor) continue
      const text = priceText(level)
      const w = g.measureText(text).width
      const box = [anchor.right ? anchor.x : anchor.x - w, anchor.y - LABEL_HEIGHT / 2, w, LABEL_HEIGHT] as const
      if (free(box) && ![...quotes, ...ticks].some((other) => overlaps(other.box, box))) {
        ticks.push({ text, x: anchor.x, y: anchor.y, align: anchor.right ? 'left' : 'right', baseline: 'middle', box })
      }
    }
    return { ticks, quotes }
  }
  const timeLine = (z: number) => (): LinePlan => {
    const at = (time: number) => input.project(xOf(time), 0, z)
    const spacing = spacingOf(at, window.left, window.right)
    if (!spacing) return { ticks: [], quotes: [] }
    const sample = g.measureText(axis.sample).width
    const step = axis.every(needed(spacing, sample) / spacing.px / TIME_TICK_GAP)
    const ticks: TickLabel[] = []
    for (let time = Math.ceil(window.left / step) * step; time <= window.right; time += step) {
      const point = at(time)
      const text = axis.label(time, step)
      if (!point || !text) continue
      const w = g.measureText(text).width
      const box = [point[0] - w / 2, point[1] + TICK_OFFSET_3D, w, LABEL_HEIGHT] as const
      if (free(box) && !ticks.some((other) => overlaps(other.box, box)))
        ticks.push({ text, x: point[0], y: point[1] + TICK_OFFSET_3D, align: 'center', baseline: 'top', box })
    }
    return { ticks, quotes: [] }
  }

  const nowX = input.now === null ? null : Math.min(width, Math.max(0, xOf(input.now)))
  const prices = choose([...(nowX === null ? [] : [priceLine(nowX)]), priceLine(width), priceLine(input.target.x)])
  const near = input.eye.z > -height / 2 ? 0 : -height
  const times = choose([timeLine(near), timeLine(input.target.z)])

  g.lineJoin = 'round'
  g.lineWidth = TICK_HALO
  g.strokeStyle = colors.plot.background
  g.fillStyle = colors.plot.text
  for (const label of [...prices.ticks, ...times.ticks]) {
    g.textAlign = label.align
    g.textBaseline = label.baseline
    g.strokeText(label.text, label.x, label.y)
    g.fillText(label.text, label.x, label.y)
  }
  // 买一卖一：实底压在刻度与地形上，不描边。
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  for (const label of prices.quotes) {
    const [left, top, w, h] = label.box
    const fill = colors.opaque[label.fill!] ?? label.fill!
    g.fillStyle = fill
    g.fillRect(snap(left), snap(top), snap(left + w) - snap(left), snap(top + h) - snap(top))
    g.fillStyle = inkOn(fill, colors.labelText)
    g.fillText(label.text, label.x, label.y)
  }
}

const overlaps = (a: readonly number[], b: readonly number[]) =>
  a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

/**
 * 一条刻度线投到画面上多挤：两头各量一小段，取每单位（一档、一毫秒）像素少的那头，连同那头在画面上的走向（单位向量）。
 * 两头都投不上（在镜头后面）、量出来不是正的有限数时给 null。
 */
function spacingOf(
  at: (value: number) => readonly [number, number] | null,
  from: number,
  to: number,
): { px: number; ux: number; uy: number } | null {
  const span = (to - from) * SPACING_SAMPLE
  if (!(span > 0)) return null
  let best: { px: number; ux: number; uy: number } | null = null
  for (const start of [from, to - span]) {
    const a = at(start)
    const b = at(start + span)
    if (!a || !b) continue
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const px = length / span
    if (!(px > 0) || !Number.isFinite(px)) continue
    if (!best || px < best.px) best = { px, ux: (b[0] - a[0]) / length, uy: (b[1] - a[1]) / length }
  }
  return best
}

/**
 * 沿刻度线相邻两个标签至少隔多少像素才不叠：横着错开一个字宽、或竖着错开一个字高，有一样就够了
 * （线竖着走要让开字高，横着走要让开字宽，斜着走取两样里近的那个）。
 */
const needed = (spacing: { ux: number; uy: number }, textWidth: number) =>
  Math.min((textWidth + TICK_PAD_3D) / Math.abs(spacing.ux), (LABEL_HEIGHT + TICK_PAD_3D) / Math.abs(spacing.uy))

/** 价格轴宽度：按最长的价格标签量。 */
export function priceAxisWidth(g: Context2D, font: string, sample: string): number {
  g.font = font
  return Math.max(MIN_PRICE_AXIS, Math.ceil(g.measureText(sample).width) + AXIS_PAD * 2)
}

const STEPS = [1, 2, 5]

/** 价格刻度隔几档：1、2、5、10、20、50…里第一个让刻度隔得够开的。 */
export function priceTickEvery(pxPerLevel: number): number {
  // 不是正的有限数（画面没有大小、投影出了问题）时不挑，免得下面一直找不到。
  if (!(pxPerLevel > 0) || !Number.isFinite(pxPerLevel)) return 1
  for (let scale = 1; ; scale *= 10) {
    for (const step of STEPS) if (step * scale * pxPerLevel >= PRICE_TICK_GAP) return step * scale
  }
}

const TIME_STEPS = [
  100, 200, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000,
  3_600_000,
]

/** 时间刻度隔多久：一串整数时长里第一个让刻度隔得够开的。 */
export function timeTickEvery(msPerPx: number): number {
  return TIME_STEPS.find((step) => step / msPerPx >= TIME_TICK_GAP) ?? TIME_STEPS[TIME_STEPS.length - 1]
}

/** 文字层：画在热力上面（画家已清过画布，画面那一块是 GPU 拷来的热力与气泡）。 */
/** 对齐到整物理像素（CSS 像素进、CSS 像素出）。 */
export const snapTo = (ratio: number) => (value: number) => Math.round(value * ratio) / ratio

/** 一条细线该有几个物理像素宽，换成 CSS 像素：css 个 CSS 像素取整到物理像素，至少 1 个。 */
export const lineWidth = (css: number, ratio: number) => Math.max(1, Math.round(css * ratio)) / ratio

export function drawOverlay(g: Context2D, input: OverlayInput): void {
  const { width, height, plotWidth, plotHeight, window, colors, ratio } = input
  const snap = snapTo(ratio)
  const hair = lineWidth(1, ratio)
  const xOf = (time: number) => ((time - window.left) / (window.right - window.left)) * plotWidth
  const yOf = (level: number) => plotHeight - ((level - window.bottom) / (window.top - window.bottom)) * plotHeight
  const pxPerLevel = plotHeight / (window.top - window.bottom)
  const priceText = (level: number) => (level * input.levelPrice).toFixed(input.decimals)

  g.font = input.font
  g.textBaseline = 'middle'

  g.save()
  g.beginPath()
  g.rect(0, 0, plotWidth, plotHeight)
  g.clip()
  if (input.volume?.length)
    drawVolume(
      g,
      input.volume,
      input.volumeMode,
      input.volumeByDelta,
      plotHeight,
      { ...colors, muted: colors.plot.muted },
      snap,
      hair,
    )
  if (input.cvd) drawCvd(g, input.cvd, input, xOf, snap, hair)
  if (input.lastPrice !== null) {
    // 最新成交价线：横贯热力区的虚线，价格轴上有同价的标签（下面）。
    const y = snap(yOf(input.lastPrice / input.levelPrice)) + hair / 2
    g.strokeStyle = colors.plot.text
    g.globalAlpha = 0.6
    g.lineWidth = hair
    g.setLineDash([2, 3])
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(plotWidth, y)
    g.stroke()
    g.setLineDash([])
    g.globalAlpha = 1
  }
  if (input.now !== null) {
    g.fillStyle = colors.plot.now
    g.fillRect(snap(xOf(input.now)), 0, hair, plotHeight)
  }
  if (input.depth?.length) drawDepth(g, input.depth, plotWidth, yOf, colors, snap)
  g.restore()

  // 价格轴。
  g.fillStyle = colors.axis
  g.fillRect(plotWidth, 0, width - plotWidth, height)
  g.fillRect(0, plotHeight, plotWidth, height - plotHeight)
  g.fillStyle = colors.grid
  g.fillRect(plotWidth, 0, hair, plotHeight)
  g.fillRect(0, plotHeight, plotWidth, hair)
  const every = priceTickEvery(pxPerLevel)
  g.fillStyle = colors.muted
  g.textAlign = 'left'
  for (let level = Math.ceil(window.bottom / every) * every; level <= window.top; level += every) {
    const y = yOf(level)
    if (y < LABEL_HEIGHT / 2 || y > plotHeight - LABEL_HEIGHT / 2) continue
    g.fillText(priceText(level), plotWidth + AXIS_PAD, y)
  }
  const labels = input.labels
  const chips: AxisChip[] = []
  if (labels?.ask != null)
    chips.push({ y: yOf(labels.ask), text: priceText(labels.ask), name: input.names?.ask, fill: colors.ask })
  if (labels?.bid != null)
    chips.push({ y: yOf(labels.bid), text: priceText(labels.bid), name: input.names?.bid, fill: colors.bid })
  for (const mark of input.marks ?? []) {
    const y = yOf(mark.level)
    if (y >= LABEL_HEIGHT / 2 && y <= plotHeight - LABEL_HEIGHT / 2)
      chips.push({ y, text: priceText(mark.level), name: mark.name, fill: mark.fill })
  }
  if (input.lastPrice !== null) {
    const y = yOf(input.lastPrice / input.levelPrice)
    // 出了热力区的不标（标签会压到时间轴上）。
    if (y >= LABEL_HEIGHT / 2 && y <= plotHeight - LABEL_HEIGHT / 2)
      chips.push({ y, text: input.lastPrice.toFixed(input.decimals), name: input.names?.last, fill: colors.text })
  }
  const spread = spreadLabels(chips.map((chip) => chip.y))
  chips.forEach((chip, index) =>
    axisLabel(
      g,
      chip.text,
      plotWidth,
      width,
      spread[index],
      colors.opaque[chip.fill] ?? chip.fill,
      colors.labelText,
      snap,
      chip.name,
    ),
  )

  // 时间轴。
  const axis = input.timeAxis ?? CLOCK_AXIS
  const step = axis.every((window.right - window.left) / plotWidth)
  g.fillStyle = colors.muted
  g.textAlign = 'center'
  for (let time = Math.ceil(window.left / step) * step; time <= window.right; time += step) {
    const x = xOf(time)
    const text = axis.label(time, step)
    if (x < 30 || x > plotWidth - 30 || !text) continue
    g.fillText(text, x, plotHeight + TIME_AXIS_HEIGHT / 2)
  }

  if (input.crosshair) drawCrosshair(g, input, yOf, priceText, snap, hair)
}

/** 价格轴上的一个彩色标签：y 是价格在画面上的位置，name 是价格线的短名。 */
type AxisChip = { y: number; text: string; name: string | undefined; fill: string }

/** 短名标签里字两边各留多少（CSS 像素）。 */
const NAME_PAD = 5

/**
 * 价格轴上的标签竖着挨得比一个标签还近时，从上往下推到刚好挨着（TradingView 价格轴上的标签同样不叠）；
 * 没挤在一起的不动。返回跟传入同一次序的位置。短名跟着标签走，所以叠在一起的标签也认得出谁是谁。
 */
export function spreadLabels(ys: readonly number[]): number[] {
  const order = ys.map((_, index) => index).sort((a, b) => ys[a] - ys[b])
  const out = [...ys]
  for (let k = 1; k < order.length; k += 1) {
    const above = out[order[k - 1]]
    if (out[order[k]] - above < LABEL_HEIGHT) out[order[k]] = above + LABEL_HEIGHT
  }
  return out
}

/**
 * 价格轴上的彩色标签（买一、卖一、最新价、十字线）。给了 name 就在标签左边接一块同色的短名（画在热力区右缘上，跟价格连成一个标签），
 * 读的人不用对着颜色猜这是哪条线。
 */
function axisLabel(
  g: Context2D,
  text: string,
  plotWidth: number,
  width: number,
  y: number,
  fill: string,
  ink: string,
  snap: (value: number) => number,
  name?: string,
) {
  g.fillStyle = fill
  const top = snap(y - LABEL_HEIGHT / 2)
  const bottom = snap(y + LABEL_HEIGHT / 2)
  g.fillRect(snap(plotWidth + 1), top, width - snap(plotWidth + 1), bottom - top)
  const color = inkOn(fill, ink)
  g.fillStyle = color
  g.textAlign = 'left'
  g.fillText(text, plotWidth + AXIS_PAD, y)
  if (name) {
    const w = g.measureText(name).width + NAME_PAD * 2
    g.fillStyle = fill
    g.fillRect(snap(plotWidth - w), top, snap(plotWidth + 1) - snap(plotWidth - w), bottom - top)
    g.fillStyle = color
    g.fillText(name, plotWidth - w + NAME_PAD, y)
  }
}

function drawDepth(
  g: Context2D,
  depth: readonly DepthBar[],
  plotWidth: number,
  yOf: (level: number) => number,
  colors: HeatmapColors,
  snap: (value: number) => number,
) {
  const largest = depth.reduce((max, bar) => Math.max(max, bar.amount), 0)
  if (largest <= 0) return
  const longest = Math.min(DEPTH_MAX, plotWidth * DEPTH_SHARE)
  const right = snap(plotWidth)
  for (const bar of depth) {
    // 每档撑满整档高：上下边都对齐到物理像素，相邻两档共用一条边，不留缝也不叠（照 ATAS Web）。
    const top = snap(yOf(bar.level + 0.5))
    const bottom = snap(yOf(bar.level - 0.5))
    const left = snap(right - Math.max(1, (bar.amount / largest) * longest))
    g.fillStyle = bar.side === 'ask' ? colors.ask : colors.bid
    g.fillRect(left, top, right - left, bottom - top)
  }
}

function drawVolume(
  g: Context2D,
  bars: readonly VolumeBar[],
  mode: VolumeMode,
  byDelta: boolean,
  plotHeight: number,
  colors: HeatmapColors,
  snap: (value: number) => number,
  hair: number,
) {
  const tallest = volumeHeight(plotHeight)
  const drawn = bars.map((bar) => ({ bar, parts: volumeParts(bar, mode, byDelta, colors) }))
  const largest = drawn.reduce((max, { parts }) => parts.reduce((m, part) => Math.max(m, part.value), max), 0)
  if (largest <= 0) return
  const base = snap(plotHeight)
  for (const { bar, parts } of drawn) {
    const left = snap(bar.x)
    const middle = snap(bar.x + bar.width / 2)
    // 相邻两桶之间留一个物理像素的缝。
    const right = snap(bar.x + bar.width) - hair
    for (const part of parts) {
      const from = part.span === 'right' ? middle : left
      const to = part.span === 'left' ? middle : right
      if (part.value <= 0 || to <= from) continue
      g.fillStyle = part.color
      const top = snap(plotHeight - (part.value / largest) * tallest)
      g.fillRect(from, top, to - from, base - top)
    }
  }
}

/**
 * CVD 条：折线（阶梯，没成交的桶之间值不变），叠在成交量条上面；上下按可见部分的最高、最低值铺满，0 在范围里时画一条细虚线，
 * 左上角标最新累计值。底下垫一层半透明底色，压在热力上也读得清。
 */
function drawCvd(
  g: Context2D,
  cvd: NonNullable<OverlayInput['cvd']>,
  input: OverlayInput,
  xOf: (time: number) => number,
  snap: (value: number) => number,
  hair: number,
) {
  const { plotWidth, plotHeight, colors, window } = input
  const height = Math.min(CVD_MAX, plotHeight * CVD_SHARE)
  const bottom = plotHeight - (input.volume ? volumeHeight(plotHeight) : 0)
  const top = bottom - height
  if (height < 8) return
  const values = [cvd.base, ...cvd.points.map((point) => point.value)]
  const low = Math.min(...values)
  const high = Math.max(...values)
  const yOf = (value: number) =>
    high === low ? (top + bottom) / 2 : bottom - ((value - low) / (high - low)) * (height - 8) - 4
  g.globalAlpha = 0.5
  g.fillStyle = colors.plot.background
  g.fillRect(0, snap(top), plotWidth, snap(bottom) - snap(top))
  g.globalAlpha = 1
  if (low < 0 && high > 0) {
    g.strokeStyle = colors.plot.grid
    g.lineWidth = hair
    g.setLineDash([3, 3])
    g.beginPath()
    g.moveTo(0, snap(yOf(0)) + hair / 2)
    g.lineTo(plotWidth, snap(yOf(0)) + hair / 2)
    g.stroke()
    g.setLineDash([])
  }
  g.strokeStyle = colors.plot.text
  g.lineWidth = hair * 1.5
  g.lineJoin = 'round'
  g.beginPath()
  let at = values[0]
  g.moveTo(0, yOf(at))
  for (const point of cvd.points) {
    g.lineTo(xOf(point.time), yOf(at))
    g.lineTo(xOf(point.time), yOf(point.value))
    at = point.value
  }
  // 最后一桶之后保持原值，画到「现在」（或窗口右边）。
  g.lineTo(Math.min(plotWidth, Math.max(0, xOf(Math.min(window.right, input.now ?? window.right)))), yOf(at))
  g.stroke()
  g.fillStyle = colors.plot.muted
  g.textAlign = 'left'
  g.fillText(`CVD ${formatCvd(at)}`, AXIS_PAD, top + 8)
}

/** CVD 的读数：大数缩写（1.2K、3.4M），带符号。 */
export const formatCvd = (value: number): string =>
  `${value > 0 ? '+' : ''}${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(value)}`

function drawCrosshair(
  g: Context2D,
  input: OverlayInput,
  yOf: (level: number) => number,
  priceText: (level: number) => string,
  snap: (value: number) => number,
  hair: number,
) {
  const { plotWidth, plotHeight, window, colors, width } = input
  const { x, y } = input.crosshair!
  if (x < 0 || x > plotWidth || y < 0 || y > plotHeight) return
  // 细虚线：线宽一个物理像素，线心在像素中间。
  const vx = snap(x) + hair / 2
  const hy = snap(y) + hair / 2
  g.strokeStyle = colors.plot.crosshair
  g.lineWidth = hair
  g.setLineDash([4, 4])
  g.beginPath()
  g.moveTo(vx, 0)
  g.lineTo(vx, plotHeight)
  g.moveTo(0, hy)
  g.lineTo(plotWidth, hy)
  g.stroke()
  g.setLineDash([])
  const crosshairFill = colors.opaque[colors.crosshair] ?? colors.crosshair
  const level = window.bottom + ((plotHeight - y) / plotHeight) * (window.top - window.bottom)
  axisLabel(
    g,
    priceText(Math.round(level)),
    plotWidth,
    width,
    yOf(Math.round(level)),
    crosshairFill,
    colors.axisInk,
    snap,
  )
  const time = window.left + (x / plotWidth) * (window.right - window.left)
  const text = (input.timeAxis ?? CLOCK_AXIS).cursor(time)
  if (!text) return
  const labelWidth = g.measureText(text).width + AXIS_PAD * 2
  const left = snap(Math.min(Math.max(0, x - labelWidth / 2), plotWidth - labelWidth))
  g.fillStyle = crosshairFill
  g.fillRect(left, snap(plotHeight + 1), snap(labelWidth), snap(TIME_AXIS_HEIGHT - 1))
  g.fillStyle = inkOn(crosshairFill, colors.axisInk)
  g.textAlign = 'center'
  g.fillText(text, left + labelWidth / 2, plotHeight + TIME_AXIS_HEIGHT / 2)
}
