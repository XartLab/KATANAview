// SPDX-License-Identifier: AGPL-3.0-only
import { BUY_IMBALANCE, SELL_IMBALANCE, barFootprint, type BarFootprint } from '../model/footprint'
import { formatVolume } from '../model/format'
import type { Bar, FootprintContent } from '../model/types'
import type { MarkCell } from '../studies/types'
import { withAlpha } from './canvas'
import { cellFill, type Layer } from './footprint-fill'
import type { Frame } from './frame'

// 足迹 GPU 画法的实例数据：一根柱建一块（Chunk），内容跟 render/footprint.ts 的 paintBar 一一对应、顺序也一样
// （两层格子 → 指标价位格子 → 描边 → 价值区竖条 → POC 框 → 数字）。实例的含义见 gpu/footprint-layer.ts 顶部的「实例布局」。
// 价格一律存成相对 base 的偏移，所以缩放与平移不用重建；只有行高档位（group）、颜色、设置、数据变了才重建。

/** 图集里有的字符：formatVolume 与 Delta 的符号、两种分隔符。 */
export const GLYPHS = '0123456789.-+KM×/'

/** 一个实例几个 float（跟 gpu/footprint-layer.ts 的 INSTANCE_FLOATS 一致）。 */
export const FLOATS = 16

export type Chunk = {
  /** 这根柱的格子实例与数字实例；序号槽（第 0 个 float）留空，装进窗口时再填。 */
  cells: Float32Array
  glyphs: Float32Array
  /** 没有价位明细：不进 GPU，由调用方画成蜡烛。 */
  plain: boolean
}

export type BuildConfig = {
  tick: number
  group: number
  /** 价格偏移的原点。 */
  base: number
  /** 价格轴倒置（向上是低价）：参考价取柱的下沿而不是上沿（照 render/footprint.ts 的 ref）。 */
  inverted: boolean
  /** 行高够不够写字。 */
  text: boolean
  /** 每个字形的步进宽度（em），跟 GLYPHS 同序。 */
  advance: readonly number[]
}

const rgba = new Map<string, readonly [number, number, number, number]>()
let probe: CanvasRenderingContext2D | null = null

/** 颜色串（#rrggbb、rgb()、rgba()、其他 CSS 颜色）换成 0..1 的 rgba（sRGB 编码值，不转线性：GPU 舞台的输出不再编码，叠色跟 Canvas2D 一样在编码值上混）；按串缓存。 */
export function parse(color: string): readonly [number, number, number, number] {
  const hit = rgba.get(color)
  if (hit) return hit
  const [r, g, b, a] = parseSrgb(color)
  const value = [r, g, b, a] as const
  rgba.set(color, value)
  return value
}

function parseSrgb(color: string): readonly [number, number, number, number] {
  let value: readonly [number, number, number, number] = [1, 0, 1, 1]
  const match = /^rgba?\(([^)]+)\)$/i.exec(color) ?? null
  if (match) {
    const [r, g, b, a] = match[1].split(',').map((part) => Number(part.trim()))
    value = [r / 255, g / 255, b / 255, a ?? 1]
  } else if (/^#[0-9a-f]{6}$/i.test(color)) {
    const n = parseInt(color.slice(1), 16)
    value = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]
  } else {
    // 命名色等：让 Canvas 自己解，读回来是 #rrggbb 或 rgba()。
    probe ??= document.createElement('canvas').getContext('2d')!
    probe.fillStyle = '#000'
    probe.fillStyle = color
    const back = probe.fillStyle
    if (back !== color || color.startsWith('#')) {
      const hex = /^#([0-9a-f]{6})$/i.exec(back)
      if (hex) {
        const n = parseInt(hex[1], 16)
        value = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]
      } else value = parseSrgb(back)
    }
  }
  return value
}

const START = { left: 0, round: 1, floor: 2 } as const
const BASE = { width: 0, round: 1, rest: 2, floor: 3, restFloor: 4, line: 5 } as const

/** 一根柱的实例数据。selected 是指标的价位格子（marks.cells）。 */
export function buildChunk(
  frame: Frame,
  bar: Bar,
  config: BuildConfig,
  selected: readonly MarkCell[] | undefined,
): Chunk {
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { tick, group, base } = config
  const footprint = barFootprint(bar, tick, group, options.imbalance, options.valueArea)
  if (!footprint || footprint.rows.price.length === 0)
    return { cells: new Float32Array(0), glyphs: new Float32Array(0), plain: true }
  const { rows } = footprint
  const cells: number[] = []
  const glyphs: number[] = []
  // 参考价：画面上最靠上的那条行边（正常是最高一行的上沿，倒置是最低一行的下沿）。
  const prices = rows.price
  const origin = config.inverted
    ? prices[0] - 0.5 * tick - base
    : prices[prices.length - 1] + (group - 0.5) * tick - base
  /** 一行的上沿与下沿价（相对 base）。 */
  const top = (price: number) => price + (group - 0.5) * tick - base
  const bottom = (price: number) => price - 0.5 * tick - base
  const cell = (
    upper: number,
    lower: number,
    kind: number,
    start: number,
    reference: number,
    fraction: number,
    direction: number,
    color: string | null,
  ) => {
    if (!color || fraction <= 0) return
    const [r, g, b, a] = parse(color)
    cells.push(0, upper, lower, kind, start, reference, fraction, direction, r, g, b, a, origin, 0, 0, 0)
  }
  const share = (value: number, max: number) => (max > 0 ? Math.min(1, Math.abs(value) / max) : 0)

  const paintLayer = (layer: Layer) => {
    const fill = cellFill(colors, layer, footprint)
    const { maxVolume, maxDelta, maxTrades, maxSide } = footprint
    for (let row = 0; row < rows.price.length; row++) {
      const [upper, lower] = [top(rows.price[row]), bottom(rows.price[row])]
      const delta = rows.buy[row] - rows.sell[row]
      switch (layer.mode) {
        case 'fullRow':
          cell(upper, lower, 0, START.left, BASE.width, 1, 1, fill(row, 'all'))
          break
        case 'bidAskLadder':
          cell(upper, lower, 0, START.left, BASE.round, 1, 1, fill(row, 'sell'))
          cell(upper, lower, 0, START.round, BASE.rest, 1, 1, fill(row, 'buy'))
          break
        case 'bidAskProfile':
          cell(upper, lower, 0, START.round, BASE.round, share(rows.sell[row], maxSide), -1, fill(row, 'sell'))
          cell(upper, lower, 0, START.round, BASE.rest, share(rows.buy[row], maxSide), 1, fill(row, 'buy'))
          break
        case 'volumeProfile':
          cell(upper, lower, 0, START.left, BASE.width, share(rows.volume[row], maxVolume), 1, fill(row, 'all'))
          break
        case 'tradesProfile':
          cell(upper, lower, 0, START.left, BASE.width, share(rows.trades[row], maxTrades), 1, fill(row, 'all'))
          break
        case 'deltaProfile':
          cell(upper, lower, 0, START.left, BASE.width, share(delta, maxDelta), 1, fill(row, 'all'))
          break
        case 'posNegDelta':
          cell(
            upper,
            lower,
            0,
            START.round,
            delta >= 0 ? BASE.rest : BASE.round,
            share(delta, maxDelta),
            delta >= 0 ? 1 : -1,
            fill(row, 'all'),
          )
          break
      }
    }
  }
  paintLayer(options)
  if (options.additional) paintLayer(options.additional)

  if (selected) {
    const seen = new Set<string>()
    for (const item of selected) {
      const start = Math.floor(Math.round(item.price / tick) / group) * group
      const id = `${start}|${item.side ?? 'full'}|${item.color}`
      if (seen.has(id)) continue
      seen.add(id)
      const [upper, lower] = [top(start * tick), bottom(start * tick)]
      if (item.side === 'bid') cell(upper, lower, 0, START.left, BASE.floor, 1, 1, item.color)
      else if (item.side === 'ask') cell(upper, lower, 0, START.floor, BASE.restFloor, 1, 1, item.color)
      else cell(upper, lower, 0, START.left, BASE.width, 1, 1, item.color)
    }
  }
  if (options.borders) {
    const color = withAlpha(colors.text, 0.18)
    for (const price of rows.price) cell(top(price), bottom(price), 1, START.left, BASE.width, 1, 1, color)
  }
  const area = footprint.valueArea
  if (options.valueArea !== null && area)
    cell(
      top(rows.price[area.high]),
      bottom(rows.price[area.low]),
      0,
      START.left,
      BASE.line,
      1,
      1,
      withAlpha(colors.text, 0.55),
    )
  if (options.poc)
    for (const row of footprint.poc)
      cell(top(rows.price[row]), bottom(rows.price[row]), 1, START.left, BASE.width, 1, 1, colors.line)

  if (config.text) {
    number(frame, footprint, config, origin, glyphs, options.content, top, bottom)
    if (options.additional && options.additional.content !== 'none')
      number(frame, footprint, config, origin, glyphs, options.additional.content, top, bottom)
  }
  return { cells: Float32Array.from(cells), glyphs: Float32Array.from(glyphs), plain: false }
}

/** 一层的数字（照 render/footprint.ts 的 paintNumbers）。 */
function number(
  frame: Frame,
  footprint: BarFootprint,
  config: BuildConfig,
  origin: number,
  out: number[],
  content: FootprintContent,
  top: (price: number) => number,
  bottom: (price: number) => number,
) {
  if (content === 'none') return
  const colors = frame.options.colors
  const strong = frame.options.footprint.imbalance?.bold === true
  const { rows, imbalance } = footprint
  const signed = (value: number) => `${value > 0 ? '+' : ''}${formatVolume(value)}`
  const tone = (value: number) => (value > 0 ? colors.up : value < 0 ? colors.down : colors.text)
  for (let row = 0; row < rows.price.length; row++) {
    const [upper, lower] = [top(rows.price[row]), bottom(rows.price[row])]
    /** 一串字：anchor 0 柱中线 / 1 右边内缩；shift 是几个 gap；align 决定从哪边算起。 */
    const write = (
      value: string,
      anchor: number,
      shift: number,
      align: 'left' | 'center' | 'right',
      color: string,
      heavy = false,
    ) => {
      const indexes = value
        .split('')
        .map((char) => GLYPHS.indexOf(char))
        .filter((at) => at >= 0)
      const total = indexes.reduce((sum, at) => sum + config.advance[at], 0)
      let offset = align === 'right' ? -total : align === 'center' ? -total / 2 : 0
      const [r, g, b, a] = parse(color)
      for (const at of indexes) {
        out.push(0, upper, lower, at, anchor, shift, offset, heavy ? 1 : 0, r, g, b, a, origin, 0, 0, 0)
        offset += config.advance[at]
      }
    }
    const buy = rows.buy[row]
    const sell = rows.sell[row]
    const delta = buy - sell
    const sellHot = (imbalance[row] & SELL_IMBALANCE) !== 0
    const buyHot = (imbalance[row] & BUY_IMBALANCE) !== 0
    const pair = (separator: string | null) => {
      const space = separator ? 2 : 1
      if (separator) write(separator, 0, 0, 'center', colors.textMuted)
      write(formatVolume(sell), 0, -space, 'right', sellHot ? colors.down : colors.text, sellHot && strong)
      write(formatVolume(buy), 0, space, 'left', buyHot ? colors.up : colors.text, buyHot && strong)
    }
    switch (content) {
      case 'bidAsk':
        pair(null)
        break
      case 'centeredBidAsk':
        pair('×')
        break
      case 'bidAskSlash':
        pair('/')
        break
      case 'volume':
        write(formatVolume(rows.volume[row]), 0, 0, 'center', colors.text)
        break
      case 'trades':
        write(formatVolume(rows.trades[row]), 0, 0, 'center', colors.text)
        break
      case 'volumeTrades':
        write(formatVolume(rows.volume[row]), 0, -1, 'right', colors.text)
        write(formatVolume(rows.trades[row]), 0, 1, 'left', colors.textMuted)
        break
      case 'volumeDelta':
        write(formatVolume(rows.volume[row]), 0, -1, 'right', colors.text)
        write(signed(delta), 0, 1, 'left', tone(delta))
        break
      case 'delta':
        write(signed(delta), 1, 0, 'right', tone(delta))
        break
      case 'centeredDelta':
        write(signed(delta), 0, 0, 'center', tone(delta))
        break
    }
  }
}
