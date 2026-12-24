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
  private samples = new Map<number, DepthSnapshot>()
  private redraw = () => {}
  constructor(private readonly tick: number) {}

  readonly primitive: ChartPrimitive = {
    layer: 'bottom',
    attached: (host) => {
      this.redraw = () => host.requestUpdate()
    },
    detached: () => {
      this.redraw = () => {}
    },
    draw: (scope) => drawHeat(scope, this.samples.values(), this.tick),
  }

  reset() {
    this.book = new OrderBook()
    this.samples.clear()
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
    const cutoff = second(sample.time - HISTORY_MS)
    for (const key of this.samples.keys()) {
      if (key >= cutoff) break
      this.samples.delete(key)
    }
    this.redraw()
    return populated(sample)
  }
}

type Column = { right: number; levels: Map<number, number> }

/** 同一像素只画一次，取最强的实际挂单（同 HeatGrid 的缩小口径），防止叠色把频繁更新误画成大单。 */
function drawHeat(scope: PrimitiveScope, samples: Iterable<DepthSnapshot>, tick: number) {
  const { ctx, dpr, bars, options, x, y } = scope
  if (!bars.length) return
  const step = barStep(bars, options.intervalMs)
  const columns = new Map<number, Column>()
  for (const sample of samples) {
    if (sample.time < bars[0].time || !populated(sample)) continue
    const at = (time: number) => Math.round(x(step ? logicalAtTime(bars, time, step) : bars.length - 1) * dpr)
    const left = at(sample.time)
    const right = Math.max(left + 1, at(sample.time + SAMPLE_MS))
    if (right <= 0 || left >= scope.width * dpr) continue
    let column = columns.get(left)
    if (!column) {
      column = { right, levels: new Map() }
      columns.set(left, column)
    }
    for (const side of [sample.bids, sample.asks]) {
      for (const { price, amount } of side) {
        if (amount > Math.abs(column.levels.get(price) ?? 0)) {
          column.levels.set(price, side === sample.bids ? amount : -amount)
        }
      }
    }
  }

  const cells = []
  let peak = 0
  for (const [left, { right, levels }] of columns) {
    const rows = new Map<number, { value: number; height: number }>()
    for (const [price, value] of levels) {
      const a = y(price + tick / 2) * dpr
      const b = y(price - tick / 2) * dpr
      const top = Math.round(Math.min(a, b))
      const bottom = Math.max(top + 1, Math.round(Math.max(a, b)))
      if (bottom <= 0 || top >= scope.height * dpr || !Number.isFinite(top)) continue
      if (Math.abs(value) > Math.abs(rows.get(top)?.value ?? 0)) {
        rows.set(top, { value, height: bottom - top })
        peak = Math.max(peak, Math.abs(value))
      }
    }
    cells.push({ left, width: right - left, rows })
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
  ctx.restore()
}
