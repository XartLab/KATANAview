import { autoGroup, barFootprint, BUY_IMBALANCE, SELL_IMBALANCE, type BarFootprint } from '../model/footprint'
import type { Bar } from '../model/types'
import { drawCandles } from './candles'
import { fontSize, px, withAlpha, type Ctx } from './canvas'
import type { Frame } from './frame'

// 足迹（图型 footprint）：每根柱画成一列按价位排的格子，照 ATAS 的 Full Row（整行铺满柱宽）。
// - 行：价位明细按「几个最小价位并一行」并好（model/footprint.ts），一行占 [最低价 − 半档, 最高价 + 半档]，跟 K 线的高低对得上。
// - 底色按 Delta：主动买多铺涨色、卖多铺跌色，深浅按这一格的 |Delta| 占这根柱里最大的 |Delta| 的几成（分 8 档，同色同深浅的格子一次填完）。
// - 数字：Bid × Ask 是左边主动卖、右边主动买；失衡的那个数用涨色 / 跌色写（可加粗）。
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

/** 足迹格子里的数：大数缩成 K / M，小的按量级留小数。 */
export function footprintNumber(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e6) return `${Number((value / 1e6).toFixed(abs >= 1e7 ? 1 : 2))}M`
  if (abs >= 1e4) return `${Number((value / 1e3).toFixed(abs >= 1e5 ? 0 : 1))}K`
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 10) return String(Number(value.toFixed(1)))
  return String(Number(value.toFixed(2)))
}

/** 这张图的最小价位：给了就用，没给按价格精度。 */
export const footprintTick = (frame: Frame) => frame.options.footprint.tickSize ?? 10 ** -frame.precision

/** 价格轴在 price 附近一个价格单位多少 CSS 像素（对数轴各处不一样，取看得见的那段）。 */
const pxPerPrice = (frame: Frame, price: number, tick: number) => Math.abs(frame.price.yOf(price) - frame.price.yOf(price + tick)) / tick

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

export function drawFootprint(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }, cache?: FootprintCache) {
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
  const geometry: Geometry = { width: Math.max(1, px(spacing - GAP, dpr)), group, tick, scale, text: options.content !== 'none' && spacing >= options.textWidth && rowPx >= TEXT_ROW, rowPx }
  const key = cache && linear ? signature(frame, geometry) : ''
  const stable = key !== '' && key === cache!.last
  if (cache) cache.last = key
  const plain: number[] = []
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const footprint = barFootprint(bar, tick, group, options.imbalance, options.valueArea)
    if (!footprint || footprint.rows.price.length === 0) { plain.push(index); continue }
    const left = px(frame.time.xOf(index), dpr) - Math.floor(geometry.width / 2)
    const [top, bottom] = edges(footprint, geometry)
    // 位图的上边：画面上 y 最小的那条行边（倒置时是最低价那边）。
    const ref = scale >= 0 ? top : bottom
    const origin = Math.round(frame.price.yOf(ref) * dpr)
    // 整根都在画面上面或下面的不画。
    const [y0, y1] = [frame.price.yOf(top), frame.price.yOf(bottom)]
    if (Math.max(y0, y1) < 0 || Math.min(y0, y1) > frame.layout.paneHeight) continue
    const height = Math.max(1, Math.round(Math.abs((top - bottom) * scale)) + 1)
    let image = key ? cache!.take(bar, key) : null
    if (!image && stable && height <= MAX_BITMAP) {
      image = new OffscreenCanvas(geometry.width, height)
      paintBar(image.getContext('2d')! as unknown as Ctx, frame, footprint, geometry, 0, (price) => Math.round((ref - price) * scale))
      cache!.put(bar, key, image)
    }
    if (image) ctx.drawImage(image, left, origin)
    else paintBar(ctx, frame, footprint, geometry, left, linear ? (price) => origin + Math.round((ref - price) * scale) : (price) => Math.round(frame.price.yOf(price) * dpr))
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
  return JSON.stringify([geometry.width, geometry.group, geometry.tick, geometry.scale.toPrecision(9), geometry.text, frame.layout.dpr, font, colors.up, colors.down, colors.text, colors.line, footprint])
}

/** 一根柱的足迹占的价格范围：最高那行的上沿、最低那行的下沿。 */
function edges(footprint: BarFootprint, { group, tick }: Geometry): [number, number] {
  const { price } = footprint.rows
  return [price[price.length - 1] + (group - 0.5) * tick, price[0] - 0.5 * tick]
}

/** 画一根柱：y 把价格换成画布上的 y（设备像素）。同色同深浅的格子一次填完。 */
function paintBar(ctx: Ctx, frame: Frame, footprint: BarFootprint, geometry: Geometry, left: number, y: (price: number) => number) {
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { dpr } = frame.layout
  const { width, group, tick } = geometry
  const { rows } = footprint
  const box = (row: number): [number, number] => {
    const a = y(rows.price[row] + (group - 0.5) * tick)
    const b = y(rows.price[row] - 0.5 * tick)
    const gap = Math.abs(b - a) > 4 * dpr ? Math.round(dpr) : 0
    return [Math.min(a, b), Math.max(1, Math.abs(b - a) - gap)]
  }
  if (options.colors !== 'none') {
    const shades = new Map<string, number[]>()
    for (let row = 0; row < rows.price.length; row++) {
      const delta = rows.buy[row] - rows.sell[row]
      let color: string
      if (options.colors === 'solid') color = withAlpha(colors.text, 0.14)
      else {
        const share = footprint.maxDelta > 0 ? Math.abs(delta) / footprint.maxDelta : 0
        const shade = Math.min(SHADES - 1, Math.floor(share * SHADES))
        color = withAlpha(delta >= 0 ? colors.up : colors.down, MIN_ALPHA + ((MAX_ALPHA - MIN_ALPHA) * shade) / (SHADES - 1))
      }
      const list = shades.get(color)
      if (list) list.push(row)
      else shades.set(color, [row])
    }
    for (const [color, list] of shades) {
      ctx.fillStyle = color
      ctx.beginPath()
      for (const row of list) { const [top, height] = box(row); ctx.rect(left, top, width, height) }
      ctx.fill()
    }
  }
  const line = Math.max(1, Math.round(dpr))
  if (options.borders) {
    ctx.strokeStyle = withAlpha(colors.text, 0.18)
    ctx.lineWidth = line
    ctx.beginPath()
    for (let row = 0; row < rows.price.length; row++) { const [top, height] = box(row); ctx.rect(left + line / 2, top + line / 2, width - line, height - line) }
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
    for (const row of footprint.poc) { const [top, height] = box(row); ctx.rect(left + line / 2, top + line / 2, width - line, height - line) }
    ctx.stroke()
  }
  if (geometry.text) paintNumbers(ctx, frame, footprint, geometry, left, box)
}

function paintNumbers(ctx: Ctx, frame: Frame, footprint: BarFootprint, geometry: Geometry, left: number, box: (row: number) => [number, number]) {
  const options = frame.options.footprint
  const colors = frame.options.colors
  const { dpr } = frame.layout
  const size = Math.min(fontSize(frame.options.font), Math.max(8, Math.floor(geometry.rowPx * 0.75)))
  const family = frame.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
  const regular = `${size * dpr}px ${family}`
  const bold = `600 ${size * dpr}px ${family}`
  const half = Math.round(3 * dpr)
  const center = left + geometry.width / 2
  const strong = options.imbalance?.bold === true
  ctx.textBaseline = 'middle'
  let font = ''
  let fill = ''
  const write = (value: string, x: number, y: number, align: CanvasTextAlign, color: string, heavy: boolean) => {
    const wanted = heavy ? bold : regular
    if (wanted !== font) { ctx.font = wanted; font = wanted }
    if (color !== fill) { ctx.fillStyle = color; fill = color }
    ctx.textAlign = align
    ctx.fillText(value, x, y)
  }
  const { rows, imbalance } = footprint
  for (let row = 0; row < rows.price.length; row++) {
    const [top, height] = box(row)
    const y = top + height / 2
    if (options.content === 'bidAsk') {
      const sell = (imbalance[row] & SELL_IMBALANCE) !== 0
      const buy = (imbalance[row] & BUY_IMBALANCE) !== 0
      write(footprintNumber(rows.sell[row]), center - half, y, 'right', sell ? colors.down : colors.text, sell && strong)
      write(footprintNumber(rows.buy[row]), center + half, y, 'left', buy ? colors.up : colors.text, buy && strong)
    } else if (options.content === 'delta') {
      const delta = rows.buy[row] - rows.sell[row]
      write(`${delta > 0 ? '+' : ''}${footprintNumber(delta)}`, center, y, 'center', delta > 0 ? colors.up : delta < 0 ? colors.down : colors.text, false)
    } else {
      write(footprintNumber(rows.volume[row]), center, y, 'center', colors.text, false)
    }
  }
}
