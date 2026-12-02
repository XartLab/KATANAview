// SPDX-License-Identifier: AGPL-3.0-only
import { barFootprint, BUY_IMBALANCE, SELL_IMBALANCE } from '../../src/model/footprint'
import { formatVolume } from '../../src/model/format'
import type { Bar } from '../../src/model/types'
import { fontSize } from '../../src/render/canvas'
import type { Frame } from '../../src/render/frame'

// 足迹的 GPU 画法（#1944 的 A、B 两臂共用）：格子底色 = 实例化矩形，数字 = 字形图集 + 实例化四边形。
// 实例数据只在数据变了时建（换柱、实时那根）；平移与缩放只改 uniform（时间轴的 x0 与间距、价格轴的 y 与每价格单位像素数）。
// 画的是 render/footprint.ts 默认配置里的两样：格子底色（Color scheme = Delta，8 档深浅）与数字（Content = Bid × Ask，失衡用涨跌色）；
// POC 描框、价值区竖条、描边没画：它们是同一类的实例化矩形，多几百到几万个，不改成本的量级（见票上的结论）。

/** 格子深浅的档数与透明度范围：跟 render/footprint.ts 的 SHADES、MIN_ALPHA、MAX_ALPHA 一致。 */
const SHADES = 8
const MIN_ALPHA = 0.12
const MAX_ALPHA = 0.7
/** 柱与柱之间留的缝、数字的左右间距，跟 render/footprint.ts 一致（CSS 像素）。 */
export const GAP = 2
export const TEXT_GAP = 3

export const CELL_STRIDE = 7
export const GLYPH_STRIDE = 9
/** 一个数最多几个字符：formatVolume 最长是「12.5K」「-1.25M」这一类。 */
const MAX_CHARS = 6

export const GLYPHS = '0123456789.-+KM'

const hex = (color: string): [number, number, number] => {
  const m = /^#([0-9a-f]{6})$/i.exec(color)
  if (!m) throw new Error(`只认 #rrggbb：${color}`)
  const v = parseInt(m[1], 16)
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

export type Atlas = {
  canvas: HTMLCanvasElement
  /** 一个字形格的宽、高（设备像素）与每个字形在格里的左边距（字形原点所在的列）。 */
  cellW: number
  cellH: number
  pad: number
  /** 最小与最大的字号（CSS 像素）；第 level 档的字号 = minSize + level。 */
  minSize: number
  maxSize: number
  /** 每个字形的步进宽度，单位 em（量自最大字号）。 */
  advanceEm: number[]
}

/** 字形图集：每个字号一行，每个字形一格，白字、透明底，按设备像素画（字号 × dpr），跟 Canvas2D 的 fillText 同一套字体与大小。 */
export function buildAtlas(family: string, dpr: number, minSize: number, maxSize: number): Atlas {
  const levels = maxSize - minSize + 1
  const bigDev = maxSize * dpr
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = `${bigDev}px ${family}`
  const advances = GLYPHS.split('').map((ch) => probe.measureText(ch).width)
  const pad = 2
  const cellW = Math.ceil(Math.max(...advances)) + pad * 2
  const cellH = Math.ceil(bigDev * 1.4) + 2
  const canvas = document.createElement('canvas')
  canvas.width = cellW * GLYPHS.length
  canvas.height = cellH * levels
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (let level = 0; level < levels; level++) {
    ctx.font = `${(minSize + level) * dpr}px ${family}`
    for (let g = 0; g < GLYPHS.length; g++) ctx.fillText(GLYPHS[g], g * cellW + pad, level * cellH + cellH / 2)
  }
  return { canvas, cellW, cellH, pad, minSize, maxSize, advanceEm: advances.map((a) => a / bigDev) }
}

export type Instances = {
  cells: Float32Array
  glyphs: Float32Array
  cellCount: number
  glyphCount: number
}

type Config = { tick: number; group: number; base: number; atlas: Atlas }

/** 一根柱的实例数据写进 cells / glyphs 的 cellAt / glyphAt 起的位置，返回各写了多少个。 */
export function writeBar(
  frame: Frame,
  config: Config,
  bar: Bar,
  index: number,
  out: Instances,
  cellAt: number,
  glyphAt: number,
): { cells: number; glyphs: number } {
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { tick, group, base, atlas } = config
  const footprint = barFootprint(bar, tick, group, options.imbalance, options.valueArea)
  if (!footprint) return { cells: 0, glyphs: 0 }
  const { rows, imbalance, maxDelta } = footprint
  const up = hex(colors.up)
  const down = hex(colors.down)
  const text = hex(colors.text)
  let cells = 0
  let glyphs = 0
  for (let row = 0; row < rows.price.length; row++) {
    const price = rows.price[row]
    const delta = rows.buy[row] - rows.sell[row]
    const level = Math.min(
      SHADES - 1,
      Math.floor((maxDelta > 0 ? Math.min(1, Math.abs(delta) / maxDelta) : 0) * SHADES),
    )
    const alpha = MIN_ALPHA + ((MAX_ALPHA - MIN_ALPHA) * level) / (SHADES - 1)
    const tone = delta >= 0 ? up : down
    const c = (cellAt + cells) * CELL_STRIDE
    out.cells.set(
      [index, price + (group - 0.5) * tick - base, price - 0.5 * tick - base, tone[0], tone[1], tone[2], alpha],
      c,
    )
    cells++
    const sellHot = (imbalance[row] & SELL_IMBALANCE) !== 0
    const buyHot = (imbalance[row] & BUY_IMBALANCE) !== 0
    const centre = price + ((group - 1) * tick) / 2 - base
    for (const [value, side, hot, hotColor] of [
      [rows.sell[row], -1, sellHot, down],
      [rows.buy[row], 1, buyHot, up],
    ] as const) {
      const str = formatVolume(value)
      const color = hot ? hotColor : text
      let total = 0
      const idx = str.split('').map((ch) => GLYPHS.indexOf(ch))
      for (const g of idx) total += atlas.advanceEm[g]
      let off = side < 0 ? -total : 0
      for (const g of idx) {
        const at = (glyphAt + glyphs) * GLYPH_STRIDE
        out.glyphs.set([index, centre, off, g, side, color[0], color[1], color[2], 1], at)
        off += atlas.advanceEm[g]
        glyphs++
      }
    }
  }
  return { cells, glyphs }
}

/** 一帧里随时间轴与价格轴变的东西（CSS 像素）：全是 uniform，不碰实例数据。 */
export type View = {
  dpr: number
  /** 画布大小，设备像素。 */
  width: number
  height: number
  /** 第 0 根柱中心的 x、柱间距、柱宽（设备像素，同 Canvas2D 的 max(1, round((间距 - 缝) × dpr))）。 */
  x0: number
  spacing: number
  barWidth: number
  /** 价格 base 在画面上的 y，与每个价格单位多少 CSS 像素（向下为正）。 */
  y0: number
  dy: number
  /** 字号档（0 起）、字号（设备像素）、数字间距（设备像素）。 */
  level: number
  sizeDev: number
  gapDev: number
  /** 一行的一半，价格单位。 */
  half: number
}

export function viewOf(frame: Frame, config: Config): View {
  const { dpr } = frame.layout
  const { tick, group, base, atlas } = config
  const y0 = frame.price.yOf(base)
  const dy = frame.price.yOf(base + 1) - y0
  const rowPx = Math.abs(dy) * tick * group
  const size = Math.min(fontSize(frame.options.font), Math.max(8, Math.floor(rowPx * 0.75)))
  const spacing = frame.time.barSpacing
  return {
    dpr,
    width: Math.round(frame.layout.width * dpr),
    height: Math.round(frame.layout.height * dpr),
    x0: frame.time.xOf(0),
    spacing,
    barWidth: Math.max(1, Math.round((spacing - GAP) * dpr)),
    y0,
    dy,
    level: Math.min(atlas.maxSize, Math.max(atlas.minSize, size)) - atlas.minSize,
    sizeDev: size * dpr,
    gapDev: Math.round(TEXT_GAP * dpr),
    half: (group * tick) / 2,
  }
}

/** 全部柱的实例数据。glyphs 在末尾给最后一根留够实时更新要的位置（它的字数会变）。 */
export function buildAll(frame: Frame, config: Config): Instances & { lastCell: number; lastGlyph: number } {
  const rowsPerBar = Math.max(...frame.bars.map((b) => (b.priceVolumes?.length ?? 0) / 5))
  const out: Instances = {
    cells: new Float32Array((frame.bars.length + 1) * rowsPerBar * CELL_STRIDE),
    glyphs: new Float32Array((frame.bars.length + 1) * rowsPerBar * 2 * MAX_CHARS * GLYPH_STRIDE),
    cellCount: 0,
    glyphCount: 0,
  }
  let lastCell = 0
  let lastGlyph = 0
  frame.bars.forEach((bar, index) => {
    if (index === frame.bars.length - 1) {
      lastCell = out.cellCount
      lastGlyph = out.glyphCount
    }
    const n = writeBar(frame, config, bar, index, out, out.cellCount, out.glyphCount)
    out.cellCount += n.cells
    out.glyphCount += n.glyphs
  })
  return { ...out, lastCell, lastGlyph }
}

export type Built = ReturnType<typeof buildAll>
export type { Config as BuildConfig }
