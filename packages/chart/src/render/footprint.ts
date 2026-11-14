// SPDX-License-Identifier: AGPL-3.0-only
import { autoGroup, barFootprint, BUY_IMBALANCE, SELL_IMBALANCE, type BarFootprint } from '../model/footprint'
import { formatVolume } from '../model/format'
import type { Bar, FootprintColors, FootprintContent, FootprintMode } from '../model/types'
import type { MarkCell } from '../studies/types'
import { drawCandles } from './candles'
import { fontSize, px, withAlpha, type Ctx } from './canvas'
import type { Frame } from './frame'
import { paletteColor, type HeatStop } from '../model/heat-color'

// 足迹（图型 footprint）：每根柱画成一列按价位排的格子，照 ATAS 的 Footprint。
// - 行：价位明细按「几个最小价位并一行」并好（model/footprint.ts），一行占 [最低价 − 半档, 最高价 + 半档]，跟 K 线的高低对得上。
// - 显示方式（Mode）定格子的形状：整格铺满、从中线往两边的长条、从左边起的长条、左右两列；配色（Color scheme）定颜色：
//   默认按 Delta 分涨跌色、深浅按 |Delta| 占这根柱里最大的几成（分 8 档，同色同深浅的格子一次填完）。
// - 数字（Content）：默认 Bid × Ask，左边主动卖、右边主动买；失衡的那个数用涨色 / 跌色写（可加粗）。
// - 第二足迹（Additional Footprint）按自己的显示方式、配色、内容画在第一层上面。
// - 指标的价位格子（marks.cells，照 ATAS 的价位选择）涂在格子底色之上、数字之下。
// - POC 那一行描一道框；价值区在柱左边画一道竖条。
// - 柱间距不到 textWidth 只留色块，不到 candleWidth 整张图画蜡烛（ATAS 的 Auto Transform Candles to Clusters）；没有价位明细的柱画蜡烛。
// - 画完的柱缓存成位图（FootprintCache，用户 2026-10-08 定的做法）：平移时直接贴，只有变了的柱（实时那根）、换了行高或缩放了价格轴才重画。

const SHADES = 8
const MIN_ALPHA = 0.12
const MAX_ALPHA = 0.7
/** 柱与柱之间留的缝（CSS 像素）。 */
const GAP = 2
/** 一行多高（CSS 像素）以上才写字。 */
const TEXT_ROW = 9

/** 这张图的最小价位：给了就用，没给按价格精度。 */
export const footprintTick = (frame: Frame) => frame.options.footprint.tickSize ?? 10 ** -frame.precision

/** 价格轴在 price 附近一个价格单位多少 CSS 像素（对数轴各处不一样，取看得见的那段）。 */
const pxPerPrice = (frame: Frame, price: number, tick: number) =>
  Math.abs(frame.price.yOf(price) - frame.price.yOf(price + tick)) / tick

/** 一行并几个最小价位：给了就用，没给按画面上一行至少多高自动挑。price 是看得见那段的价（对数轴按它量行高）。 */
export function footprintGroup(frame: Frame, tick: number, price: number): number {
  const { rows, rowHeight } = frame.options.footprint
  if (rows !== null) return Math.max(1, Math.round(rows))
  return autoGroup(tick, pxPerPrice(frame, price, tick), rowHeight)
}

type Entry = { key: string; image: OffscreenCanvas }

/**
 * 画完的柱的位图，引擎持有一份、经 Frame 交给画法。柱是不可变的对象（实时那根每次更新都是新的），按柱对象认；
 * 画法参数（行高、柱宽、价格轴的缩放、颜色、设置）变了就重画。每画一帧只留这一帧用到的（看得见的柱），内存不涨。
 */
export class FootprintCache {
  private kept = new Map<Bar, Entry>()
  private used = new Map<Bar, Entry>()
  /** 上一帧的画法参数。跟这一帧不一样（正在缩放价格轴、自动缩放还在缓动）时没缓存上的柱现画、不存：存了下一帧也用不上。 */
  last = ''

  take(bar: Bar, key: string): OffscreenCanvas | null {
    const entry = this.kept.get(bar)
    if (!entry || entry.key !== key) return null
    this.used.set(bar, entry)
    return entry.image
  }

  put(bar: Bar, key: string, image: OffscreenCanvas) {
    this.used.set(bar, { key, image })
  }

  /** 一帧画完：没用到的丢掉。 */
  sweep() {
    this.kept = this.used
    this.used = new Map()
  }

  /** 全部丢掉（网页字体载完时：用后备字体画的位图不能再贴）。 */
  clear() {
    this.kept = new Map()
    this.used = new Map()
    this.last = ''
  }

  get size() {
    return this.kept.size
  }
}

/** 一张位图最多多高（设备像素，再高就现画）：放大价格轴后一根柱能有几万像素高，Chromium 贴 65535 像素以上的位图什么都不画，内存也会暴涨。 */
const MAX_BITMAP = 8192

/** 画一根柱要的东西：柱宽（设备像素）、几档并一行、最小价位、价格轴的缩放（每个价格单位多少设备像素，倒置时是负的）、写不写字、行高（CSS 像素）。 */
type Geometry = { width: number; group: number; tick: number; scale: number; text: boolean; rowPx: number }

/** cells：指标的价位格子按柱的序号分好（见 study-marks.ts 的 cellsByBar）。 */
export function drawFootprint(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number; volume: number },
  cache?: FootprintCache,
  cells?: ReadonlyMap<number, readonly MarkCell[]>,
) {
  const options = frame.options.footprint
  const spacing = frame.time.barSpacing
  if (spacing < options.candleWidth) return drawCandles(ctx, frame, extent, false)
  const { dpr } = frame.layout
  const tick = footprintTick(frame)
  const reference = frame.bars[extent.to]?.close ?? frame.bars[frame.bars.length - 1].close
  const group = footprintGroup(frame, tick, reference)
  // 价格轴是线性的（常规、百分比、倒置）时，一根柱在画面里只差一个平移，位图能贴；对数轴每次按价格轴现画。
  const linear = frame.price.mode !== 'log'
  const scale = (frame.price.yOf(reference) - frame.price.yOf(reference + 1)) * dpr
  const rowPx = pxPerPrice(frame, reference, tick) * group * tick
  const geometry: Geometry = {
    width: Math.max(1, px(spacing - GAP, dpr)),
    group,
    tick,
    scale,
    text: options.content !== 'none' && spacing >= options.textWidth && rowPx >= TEXT_ROW,
    rowPx,
  }
  const key = cache && linear ? signature(frame, geometry) : ''
  const stable = key !== '' && key === cache!.last
  if (cache) cache.last = key
  const plain: number[] = []
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const footprint = barFootprint(bar, tick, group, options.imbalance, options.valueArea)
    if (!footprint || footprint.rows.price.length === 0) {
      plain.push(index)
      continue
    }
    const left = px(frame.time.xOf(index), dpr) - Math.floor(geometry.width / 2)
    const [top, bottom] = edges(footprint, geometry)
    // 位图的上边：画面上 y 最小的那条行边（倒置时是最低价那边）。
    const ref = scale >= 0 ? top : bottom
    const origin = Math.round(frame.price.yOf(ref) * dpr)
    // 整根都在画面上面或下面的不画。
    const [y0, y1] = [frame.price.yOf(top), frame.price.yOf(bottom)]
    if (Math.max(y0, y1) < 0 || Math.min(y0, y1) > frame.layout.paneHeight) continue
    const height = Math.max(1, Math.round(Math.abs((top - bottom) * scale)) + 1)
    const selected = cells?.get(index)
    // 价位格子画进位图：格子变了（指标重算、开关）这根要重画。
    const entry = selected?.length ? `${key}|${JSON.stringify(selected)}` : key
    let image = key ? cache!.take(bar, entry) : null
    if (!image && stable && height <= MAX_BITMAP) {
      image = new OffscreenCanvas(geometry.width, height)
      paintBar(
        image.getContext('2d')! as unknown as Ctx,
        frame,
        footprint,
        geometry,
        0,
        (price) => Math.round((ref - price) * scale),
        selected,
      )
      cache!.put(bar, entry, image)
    }
    if (image) ctx.drawImage(image, left, origin)
    else
      paintBar(
        ctx,
        frame,
        footprint,
        geometry,
        left,
        linear
          ? (price) => origin + Math.round((ref - price) * scale)
          : (price) => Math.round(frame.price.yOf(price) * dpr),
        selected,
      )
  }
  cache?.sweep()
  // 没有价位明细的柱一段一段画成蜡烛。
  for (let start = 0; start < plain.length;) {
    let end = start
    while (end + 1 < plain.length && plain[end + 1] === plain[end] + 1) end++
    drawCandles(ctx, frame, { ...extent, from: plain[start], to: plain[end] }, false)
    start = end + 1
  }
}

/** 位图的键：会改变一根柱样子的东西（价格轴只看缩放，平移不算）。 */
function signature(frame: Frame, geometry: Geometry): string {
  const { colors, font, footprint } = frame.options
  return JSON.stringify([
    geometry.width,
    geometry.group,
    geometry.tick,
    geometry.scale.toPrecision(9),
    geometry.text,
    frame.layout.dpr,
    font,
    colors.up,
    colors.down,
    colors.text,
    colors.line,
    footprint,
  ])
}

/** 一根柱的足迹占的价格范围：最高那行的上沿、最低那行的下沿。 */
function edges(footprint: BarFootprint, { group, tick }: Geometry): [number, number] {
  const { price } = footprint.rows
  return [price[price.length - 1] + (group - 0.5) * tick, price[0] - 0.5 * tick]
}

/** 一层足迹的画法：内容、显示方式、配色（第一层来自选项本身，叠加的第二层来自 additional）。 */
export type Layer = { content: FootprintContent; mode: FootprintMode; colors: FootprintColors }

/** 热力色板（Heatmap by Volume / Trades / Delta）：深蓝 → 青 → 黄 → 红，跟热力图的冷热一个方向。 */
const HEAT: readonly HeatStop[] = [
  [0, '#14305c'],
  [0.35, '#1f7fa8'],
  [0.6, '#3fb68b'],
  [0.8, '#e0c14a'],
  [1, '#e8503a'],
]
const HEAT_STEPS = 16
const PROFILES = new Set<FootprintMode>([
  'bidAskProfile',
  'volumeProfile',
  'tradesProfile',
  'deltaProfile',
  'posNegDelta',
])

/** 画一根柱：y 把价格换成画布上的 y（设备像素）。同色同深浅的格子一次填完。selected 是指标的价位格子。 */
function paintBar(
  ctx: Ctx,
  frame: Frame,
  footprint: BarFootprint,
  geometry: Geometry,
  left: number,
  y: (price: number) => number,
  selected?: readonly MarkCell[],
) {
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { dpr } = frame.layout
  const { width, group, tick } = geometry
  const { rows } = footprint
  /** 从 start 价起的那一行：上边与高（设备像素），行与行之间留 1px 缝。 */
  const span = (start: number): [number, number] => {
    const a = y(start + (group - 0.5) * tick)
    const b = y(start - 0.5 * tick)
    const gap = Math.abs(b - a) > 4 * dpr ? Math.round(dpr) : 0
    return [Math.min(a, b), Math.max(1, Math.abs(b - a) - gap)]
  }
  const box = (row: number) => span(rows.price[row])
  paintCells(ctx, frame, footprint, width, left, box, options)
  if (options.additional) paintCells(ctx, frame, footprint, width, left, box, options.additional)
  if (selected) paintSelected(ctx, selected, geometry, left, span)
  const line = Math.max(1, Math.round(dpr))
  if (options.borders) {
    ctx.strokeStyle = withAlpha(colors.text, 0.18)
    ctx.lineWidth = line
    ctx.beginPath()
    for (let row = 0; row < rows.price.length; row++) {
      const [top, height] = box(row)
      ctx.rect(left + line / 2, top + line / 2, width - line, height - line)
    }
    ctx.stroke()
  }
  const area = footprint.valueArea
  if (options.valueArea !== null && area) {
    const [highTop, highHeight] = box(area.high)
    const [lowTop, lowHeight] = box(area.low)
    const from = Math.min(highTop, lowTop)
    ctx.fillStyle = withAlpha(colors.text, 0.55)
    ctx.fillRect(left, from, line * 2, Math.max(highTop + highHeight, lowTop + lowHeight) - from)
  }
  if (options.poc && footprint.poc.length) {
    ctx.strokeStyle = colors.line
    ctx.lineWidth = line
    ctx.beginPath()
    for (const row of footprint.poc) {
      const [top, height] = box(row)
      ctx.rect(left + line / 2, top + line / 2, width - line, height - line)
    }
    ctx.stroke()
  }
  if (!geometry.text) return
  paintNumbers(ctx, frame, footprint, geometry, left, box, options.content)
  if (options.additional && options.additional.content !== 'none')
    paintNumbers(ctx, frame, footprint, geometry, left, box, options.additional.content)
}

/** 指标的价位格子：一行（几个最小价位并的一行）同一边同一种颜色只涂一次，并一行的几档都失衡时颜色不叠深。 */
function paintSelected(
  ctx: Ctx,
  selected: readonly MarkCell[],
  { width, group, tick }: Geometry,
  left: number,
  span: (start: number) => [number, number],
) {
  const half = Math.floor(width / 2)
  const seen = new Set<string>()
  for (const cell of selected) {
    const start = Math.floor(Math.round(cell.price / tick) / group) * group
    const id = `${start}|${cell.side ?? 'full'}|${cell.color}`
    if (seen.has(id)) continue
    seen.add(id)
    const [top, height] = span(start * tick)
    const [x, w] =
      cell.side === 'bid' ? [left, half] : cell.side === 'ask' ? [left + half, width - half] : [left, width]
    ctx.fillStyle = cell.color
    ctx.fillRect(x, top, w, height)
  }
}

/** 一层的格子颜色（Canvas2D 与 GPU 画法共用）：返回「第 row 行、side 那一边（all 整格 / buy / sell）」的颜色，null 不铺。 */
export function cellFill(
  colors: { up: string; down: string; text: string },
  layer: Layer,
  footprint: BarFootprint,
): (row: number, side: 'all' | 'buy' | 'sell') => string | null {
  const { rows, maxVolume, maxDelta, maxTrades, maxSide } = footprint
  const profile = PROFILES.has(layer.mode)
  const share = (value: number, max: number) => (max > 0 ? Math.min(1, Math.abs(value) / max) : 0)
  // 深浅分 8 档（同色同深浅的一次填完）；长条类的底子更实一点，不然短的看不见。
  const shade = (color: string, t: number) => {
    const level = Math.min(SHADES - 1, Math.floor(t * SHADES))
    const low = profile ? 0.35 : MIN_ALPHA
    return withAlpha(color, low + ((MAX_ALPHA - low) * level) / (SHADES - 1))
  }
  const heat = (t: number) => {
    const [r, g, b] = paletteColor(HEAT, Math.round(t * (HEAT_STEPS - 1)) / (HEAT_STEPS - 1))
    return `rgba(${r},${g},${b},0.85)`
  }
  return (row, side) => {
    const buy = rows.buy[row]
    const sell = rows.sell[row]
    const delta = buy - sell
    const own = side === 'buy' ? buy : side === 'sell' ? sell : 0
    const sided = side === 'buy' ? colors.up : colors.down
    switch (layer.colors) {
      case 'none':
        return profile ? withAlpha(colors.text, 0.35) : null
      case 'solid':
        return withAlpha(colors.text, profile ? 0.4 : 0.14)
      case 'delta':
        return side === 'all'
          ? shade(delta >= 0 ? colors.up : colors.down, share(delta, maxDelta))
          : shade(sided, share(own, maxSide))
      case 'volumeProportion':
        return shade(colors.text, side === 'all' ? share(rows.volume[row], maxVolume) : share(own, maxSide))
      case 'tradesProportion':
        return shade(colors.text, share(rows.trades[row], maxTrades))
      case 'bidAskProportion':
        return side === 'all'
          ? shade(buy >= sell ? colors.up : colors.down, share(Math.max(buy, sell), maxSide))
          : shade(sided, share(own, maxSide))
      case 'heatVolume':
        return heat(side === 'all' ? share(rows.volume[row], maxVolume) : share(own, maxSide))
      case 'heatTrades':
        return heat(share(rows.trades[row], maxTrades))
      case 'heatDelta':
        return heat(share(delta, maxDelta))
    }
  }
}

/** 一层的格子或长条：形状按显示方式，颜色按配色；同一种颜色的进一条路径一次填完。 */
function paintCells(
  ctx: Ctx,
  frame: Frame,
  footprint: BarFootprint,
  width: number,
  left: number,
  box: (row: number) => [number, number],
  layer: Layer,
) {
  const { rows, maxVolume, maxDelta, maxTrades, maxSide } = footprint
  const share = (value: number, max: number) => (max > 0 ? Math.min(1, Math.abs(value) / max) : 0)
  const fill = cellFill(frame.options.colors, layer, footprint)
  const shapes = new Map<string, number[]>()
  const add = (color: string | null, x: number, top: number, w: number, h: number) => {
    if (!color || w <= 0) return
    const list = shapes.get(color)
    if (list) list.push(x, top, w, h)
    else shapes.set(color, [x, top, w, h])
  }
  const half = Math.round(width / 2)
  for (let row = 0; row < rows.price.length; row++) {
    const [top, height] = box(row)
    const delta = rows.buy[row] - rows.sell[row]
    switch (layer.mode) {
      case 'fullRow':
        add(fill(row, 'all'), left, top, width, height)
        break
      case 'bidAskLadder':
        add(fill(row, 'sell'), left, top, half, height)
        add(fill(row, 'buy'), left + half, top, width - half, height)
        break
      case 'bidAskProfile': {
        const sell = Math.round(half * share(rows.sell[row], maxSide))
        add(fill(row, 'sell'), left + half - sell, top, sell, height)
        add(fill(row, 'buy'), left + half, top, Math.round((width - half) * share(rows.buy[row], maxSide)), height)
        break
      }
      case 'volumeProfile':
        add(fill(row, 'all'), left, top, Math.round(width * share(rows.volume[row], maxVolume)), height)
        break
      case 'tradesProfile':
        add(fill(row, 'all'), left, top, Math.round(width * share(rows.trades[row], maxTrades)), height)
        break
      case 'deltaProfile':
        add(fill(row, 'all'), left, top, Math.round(width * share(delta, maxDelta)), height)
        break
      case 'posNegDelta': {
        const length = Math.round((delta >= 0 ? width - half : half) * share(delta, maxDelta))
        add(fill(row, 'all'), delta >= 0 ? left + half : left + half - length, top, length, height)
        break
      }
    }
  }
  for (const [color, boxes] of shapes) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let at = 0; at < boxes.length; at += 4) ctx.rect(boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3])
    ctx.fill()
  }
}

/** 一层的数字（照 ATAS 的 Content）。失衡的那个数用涨跌色写（可加粗）。 */
function paintNumbers(
  ctx: Ctx,
  frame: Frame,
  footprint: BarFootprint,
  geometry: Geometry,
  left: number,
  box: (row: number) => [number, number],
  content: FootprintContent,
) {
  if (content === 'none') return
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { dpr } = frame.layout
  const size = Math.min(fontSize(frame.options.font), Math.max(8, Math.floor(geometry.rowPx * 0.75)))
  const family = frame.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
  const regular = `${size * dpr}px ${family}`
  const bold = `600 ${size * dpr}px ${family}`
  const gap = Math.round(3 * dpr)
  const center = left + geometry.width / 2
  const right = left + geometry.width - Math.round(4 * dpr)
  const strong = options.imbalance?.bold === true
  ctx.textBaseline = 'middle'
  let font = ''
  let fill = ''
  const write = (value: string, x: number, y: number, align: CanvasTextAlign, color: string, heavy = false) => {
    const wanted = heavy ? bold : regular
    if (wanted !== font) {
      ctx.font = wanted
      font = wanted
    }
    if (color !== fill) {
      ctx.fillStyle = color
      fill = color
    }
    ctx.textAlign = align
    ctx.fillText(value, x, y)
  }
  const signed = (value: number) => `${value > 0 ? '+' : ''}${formatVolume(value)}`
  const tone = (value: number) => (value > 0 ? colors.up : value < 0 ? colors.down : colors.text)
  const { rows, imbalance } = footprint
  for (let row = 0; row < rows.price.length; row++) {
    const [top, height] = box(row)
    const y = top + height / 2
    const buy = rows.buy[row]
    const sell = rows.sell[row]
    const delta = buy - sell
    const sellHot = (imbalance[row] & SELL_IMBALANCE) !== 0
    const buyHot = (imbalance[row] & BUY_IMBALANCE) !== 0
    const pair = (separator: string | null) => {
      const space = separator ? gap * 2 : gap
      if (separator) write(separator, center, y, 'center', colors.textMuted)
      write(formatVolume(sell), center - space, y, 'right', sellHot ? colors.down : colors.text, sellHot && strong)
      write(formatVolume(buy), center + space, y, 'left', buyHot ? colors.up : colors.text, buyHot && strong)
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
        write(formatVolume(rows.volume[row]), center, y, 'center', colors.text)
        break
      case 'trades':
        write(formatVolume(rows.trades[row]), center, y, 'center', colors.text)
        break
      case 'volumeTrades':
        write(formatVolume(rows.volume[row]), center - gap, y, 'right', colors.text)
        write(formatVolume(rows.trades[row]), center + gap, y, 'left', colors.textMuted)
        break
      case 'volumeDelta':
        write(formatVolume(rows.volume[row]), center - gap, y, 'right', colors.text)
        write(signed(delta), center + gap, y, 'left', tone(delta))
        break
      case 'delta':
        write(signed(delta), right, y, 'right', tone(delta))
        break
      case 'centeredDelta':
        write(signed(delta), center, y, 'center', tone(delta))
        break
    }
  }
}
