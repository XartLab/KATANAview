// SPDX-License-Identifier: AGPL-3.0-only
import {
  HEAT_ROWS,
  OrderBook,
  heatPosition,
  type ChartPrimitive,
  type DepthLevel,
  type DepthSnapshot,
  type DepthUpdate,
  type PrimitiveScope,
} from '@katanaview/chart'
import { barStep, logicalAtTime } from '../group-sync'

// OpenMarket 订单簿热力（2026-12-24 读 https://openmarket.xyz/learn/order-flow/order-book-heatmap）：
// 画在蜡烛后，挂单越多颜色越强。采样与截档沿用独立热力图的历史口径（#32，每秒一本，15 分钟，每侧半张瓦片）。
export const SAMPLE_MS = 1_000
export const HISTORY_MS = 15 * 60_000
export const LEVELS = HEAT_ROWS / 2

function nearest(side: Map<number, number>, best: number | null, tick: number): DepthLevel[] {
  const levels: DepthLevel[] = []
  if (best !== null) {
    for (const [price, amount] of side) {
      if (Math.round(Math.abs(price - best) / tick) < LEVELS) levels.push({ price, amount })
    }
  }
  return levels
}

const second = (time: number) => Math.floor(time / SAMPLE_MS)
const populated = (sample: DepthSnapshot) => sample.bids.length > 0 || sample.asks.length > 0

/** 一秒内保留最后一次实测，没收到更新的秒留空。只在数据源给的时间轴上滚动。 */
export class BookHeat {
  private book = new OrderBook()
  private cache: Cache = { scale: '', columns: new Map() }
  private samples = new Map<number, DepthSnapshot>()
  private latest: DepthSnapshot | null = null
  private redraw = () => {}
  private readonly tick: number
  constructor(tick: number) {
    this.tick = tick
  }

  readonly primitive: ChartPrimitive = {
    layer: 'bottom',
    attached: (host) => {
      this.redraw = () => host.requestUpdate()
    },
    detached: () => {
      this.redraw = () => {}
    },
    draw: (scope) => drawHeat(scope, this.samples.values(), this.tick, this.cache, this.latest),
  }

  reset() {
    this.book = new OrderBook()
    this.latest = null
    this.samples.clear()
    this.cache.columns.clear()
    this.redraw()
  }

  history(history: DepthSnapshot[]) {
    // 先订后补，历史晚到也不能覆盖已收到的实时整本（包括撤光后的空本）。
    const samples = new Map<number, DepthSnapshot>()
    for (const sample of history) {
      const key = second(sample.time)
      if (populated(sample) && !this.samples.has(key)) samples.set(key, sample)
    }
    if (!samples.size) return false
    this.samples = new Map([...samples, ...this.samples])
    this.redraw()
    return true
  }

  depth(update: DepthUpdate) {
    const book = this.book
    book.apply(update)
    if (book.time === null) return null
    const sample = {
      time: book.time,
      bids: nearest(book.bids, book.bestBid(), this.tick),
      asks: nearest(book.asks, book.bestAsk(), this.tick),
    }
    this.samples.set(second(sample.time), sample)
    this.latest = populated(sample) ? sample : null
    const cutoff = second(sample.time - HISTORY_MS)
    for (const key of this.samples.keys()) {
      if (key >= cutoff) break
      this.samples.delete(key)
    }
    this.redraw()
    return populated(sample)
  }
}

type Column = { right: number; books: DepthSnapshot[] }
type Rows = Map<number, { value: number; height: number }>
type Cache = { scale: string; columns: Map<DepthSnapshot, ReturnType<typeof project>> }

/** 同一像素只画一次，取最强的实际挂单（同 HeatGrid 的缩小口径），防止叠色把频繁更新误画成大单。 */
function project({ dpr, height, y }: PrimitiveScope, books: DepthSnapshot[], tick: number) {
  const levels = new Map<number, number>()
  for (const sample of books) {
    for (const side of [sample.bids, sample.asks]) {
      for (const { price, amount } of side) {
        if (amount > Math.abs(levels.get(price) ?? 0)) levels.set(price, side === sample.bids ? amount : -amount)
      }
    }
  }
  const rows: Rows = new Map()
  let peak = 0
  for (const [price, value] of levels) {
    const a = y(price + tick / 2) * dpr
    const b = y(price - tick / 2) * dpr
    const top = Math.round(Math.min(a, b))
    const bottom = Math.max(top + 1, Math.round(Math.max(a, b)))
    if (bottom <= 0 || top >= height * dpr || !Number.isFinite(top)) continue
    if (Math.abs(value) > Math.abs(rows.get(top)?.value ?? 0)) {
      rows.set(top, { value, height: bottom - top })
      peak = Math.max(peak, Math.abs(value))
    }
  }
  return { books, rows, peak }
}

function drawHeat(
  scope: PrimitiveScope,
  samples: Iterable<DepthSnapshot>,
  tick: number,
  cache: Cache,
  latest: DepthSnapshot | null,
) {
  const { ctx, dpr, bars, options, x, priceAt, height } = scope
  if (!bars.length) return
  const step = barStep(bars, options.intervalMs)
  const at = (time: number) => Math.round(x(step ? logicalAtTime(bars, time, step) : bars.length - 1) * dpr)
  const columns = new Map<number, Column>()
  for (const sample of samples) {
    if (sample.time < bars[0].time || !populated(sample)) continue
    const left = at(sample.time)
    const right = Math.max(left + 1, at(sample.time + SAMPLE_MS))
    if (right <= 0 || left >= scope.width * dpr) continue
    const column = columns.get(left)
    if (column) {
      column.books.push(sample)
      column.right = Math.max(column.right, right)
    } else columns.set(left, { right, books: [sample] })
  }

  // 只留上一帧的投影。横向滚动重新算列，列里的整本和纵轴都没变时复用行。
  const scale = [dpr, height, options.priceScale.mode, priceAt(0), priceAt(height)].join('/')
  const previous = cache.columns
  if (scale !== cache.scale) previous.clear()
  cache.scale = scale
  cache.columns = new Map()
  const cells: { left: number; width: number; rows: Rows }[] = []
  let peak = 0
  for (const [left, { right, books }] of [...columns].sort(([a], [b]) => a - b)) {
    const old = previous.get(books[0])
    const column =
      old && old.books.length === books.length && books.every((book, i) => book === old.books[i])
        ? old
        : project(scope, books, tick)
    cache.columns.set(books[0], column)
    peak = Math.max(peak, column.peak)
    // 实时采样的毫秒偏移会变，连续两列有交叠时在后一本的采样位置截断。
    const prior = cells.at(-1)
    if (prior) prior.width = Math.min(prior.width, left - prior.left)
    cells.push({ left, width: right - left, rows: column.rows })
  }
  ctx.save()
  for (const { left, width, rows } of cells) {
    for (const [top, { value, height }] of rows) {
      ctx.fillStyle = value > 0 ? options.colors.bid : options.colors.ask
      // 最淡沿用 pickedDayBand 的底纹，最浓仍给网格和背景留一半。
      const strength = heatPosition(Math.abs(value), 0, peak) ?? 0
      ctx.globalAlpha = 0.16 + (0.5 - 0.16) * strength
      ctx.fillRect(left, top, width, height)
    }
  }
  // OpenMarket 同页的最新挂单条。分钟图上单秒往往不足一个像素，不把热力带向前或向后拉长。
  // 只用最后一根之后的留白，与时间列隔开一个设备像素；最新整本单独归一，不拿历史峰值压小现在的量。
  const last = bars[bars.length - 1].time
  const edge = Math.floor(scope.width * dpr)
  const room = edge - Math.ceil(x(bars.length) * dpr) - 1
  if (latest && latest.time >= last && latest.time < last + step && at(last) >= 0 && room > 0) {
    const current = project(scope, [latest], tick)
    for (const [top, { value, height }] of current.rows) {
      const width = Math.max(1, Math.round((room * Math.abs(value)) / current.peak))
      ctx.fillStyle = value > 0 ? options.colors.bid : options.colors.ask
      ctx.globalAlpha = 0.5
      ctx.fillRect(edge - width, top, width, height)
    }
  }
  ctx.restore()
}
