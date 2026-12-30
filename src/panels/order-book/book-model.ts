// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type Trade } from '@katanaview/chart'
import { DepthChanges, TradeTally, domRows, type DomRow } from '../kit/market/dom-model'
import { groupSide } from '../kit/toolbar/grouping'
import type { Settings } from '../kit/types'
import { heatRange, type HeatRange } from './heat-colors'

// OpenMarket 订单簿量尺（Orderbook-D2ahvKmg.js，2026-12-22）：新高立即生效，
// 降低延后两秒，按行情时间计，让回放与实时报价遵守同一时间轴。
const HOLD_MS = 2000
const DEPTH_LEVELS = 20
type Levels = ReadonlyMap<number, number>
type Sides = { bid: Levels; ask: Levels }

// OpenMarket worker-impl-DTlR8ny7.js，2026-12-22：1/5/30 秒挂撤按两次同侧快照差计算，
// 尚未积满窗口时取最早一秒。每次 groupSide 都生成新表，保留同一秒最后一帧即可。
class PullHistory {
  private frames: { second: number; levels: Sides }[] = []
  private step = 0
  read(time: number, step: number, levels: Sides, seconds: number, quoteWidth: number): Sides {
    const second = Math.floor(time / 1000)
    const last = this.frames.at(-1)
    if (this.step !== step || (last && second < last.second)) this.frames = []
    this.step = step
    if (this.frames.at(-1)?.second === second) this.frames.pop()
    while (this.frames.length && this.frames[0]!.second < second - 30) this.frames.shift()
    let before = this.frames[0]
    for (const frame of this.frames) {
      if (frame.second > second - seconds) break
      before = frame
    }
    this.frames.push({ second, levels })
    const diff = (side: 'bid' | 'ask') => {
      const out = new Map<number, number>()
      if (!before || seconds === 0) return out
      const old = before.levels[side]
      const next = levels[side]
      const record = (index: number, change: number) => {
        if (change) out.set(index, quoteWidth ? change * index * quoteWidth : change)
      }
      for (const [index, value] of next) record(index, value - (old.get(index) ?? 0))
      for (const [index, value] of old) if (!next.has(index)) record(index, -value)
      return out
    }
    return { bid: diff('bid'), ask: diff('ask') }
  }
}

type Scale = 'bid' | 'ask' | 'total' | 'p80' | 'p99'
class PeakScale {
  private readonly peaks = new Map<Scale, { value: number; time: number }>()
  private grouping = ''

  update(step: number, usd: boolean, time: number) {
    const key = step + ':' + usd
    if (key !== this.grouping) {
      this.grouping = key
      this.peaks.clear()
    }
    return (id: Scale, value: number) => {
      const peak = this.peaks.get(id)
      if (peak && time >= peak.time && time - peak.time < HOLD_MS && value <= peak.value) return peak.value
      this.peaks.set(id, { value, time })
      return value
    }
  }
}

// 每份订阅只积算一次。切换配色、调列、合并价位均不清除已有成交。
export class BookStream {
  depth = new OrderBook()
  scale = new PeakScale()
  pulls = new PullHistory()
  private previous: number | null = null
  private direction: 'buy' | 'sell' | null = null
  readonly tally: TradeTally
  readonly changes: DepthChanges
  last: Trade | undefined
  readonly tick: number
  constructor(tick: number, retention: number) {
    this.tick = tick
    this.tally = new TradeTally(tick, retention)
    this.changes = new DepthChanges(tick)
  }
  trade(trades: Trade[]) {
    this.tally.add(trades, { bid: this.depth.bestBid(), ask: this.depth.bestAsk() })
    this.changes.trade(trades)
    this.last = trades.at(-1) ?? this.last
  }
  // OpenMarket worker-impl-DTlR8ny7.js 的单源成交价优先，尚无成交时退至盘口中间价。
  price(bid: number | null, ask: number | null) {
    const midPrice = this.last?.price ?? (bid !== null && ask !== null ? (bid + ask) / 2 : (bid ?? ask))
    if (midPrice === null) this.direction = null
    else if (this.previous !== null && midPrice !== this.previous)
      this.direction = midPrice > this.previous ? 'buy' : 'sell'
    this.previous = midPrice
    return { midPrice, direction: this.direction }
  }
  clearChanges() {
    this.changes.clear()
    this.pulls = new PullHistory()
  }
  disconnect() {
    this.depth = new OrderBook()
    this.previous = null
    this.direction = null
    this.scale = new PeakScale()
    this.last = undefined
    this.tally.reset()
    this.clearChanges()
  }
}

export type BookFrame = {
  bidTicks: number | null
  askTicks: number | null
  asks: DomRow[]
  bids: DomRow[]
  last: Trade | undefined
  midPrice: number | null
  direction: 'buy' | 'sell' | null
  bestIndex: number | null
  heat: HeatRange
  pullStack: Sides
  maxChange: number
  share: number | null
  spread: number | null
  maxSize: { bid: number; ask: number }
  maxTotal: number
  maxVolume: number
  minOffset: number
  maxOffset: number
  offset: number
}

// 最优报价之间保留价差，不补出不存在的挂单。滚动只改变观察窗口，累计量仍从真实买一、卖一开始算。
export function bookFrame(
  stream: BookStream,
  settings: Settings,
  step: number,
  count: number,
  offset: number,
  anchor: number | null = null,
  linkedTop?: number,
): BookFrame | null {
  const { depth, tally, changes, tick, last } = stream
  if (depth.time === null) return null
  const bid = depth.bestBid()
  const ask = depth.bestAsk()
  const buyLevels = groupSide(depth.bids, tick, step, 'bid')
  const sellLevels = groupSide(depth.asks, tick, step, 'ask')
  const bids = [...buyLevels.keys()].sort((a, b) => b - a)
  const asks = [...sellLevels.keys()].sort((a, b) => a - b)
  const length = (keys: number[]) =>
    settings.emptyLevels && keys.length ? Math.abs(keys[0]! - keys.at(-1)!) + 1 : keys.length
  const split = settings.layout === 'split'
  const askCount = settings.mode === 'bids' ? 0 : count
  const bidCount = settings.mode === 'asks' ? 0 : count
  const minOffset = bidCount ? Math.min(0, bidCount - length(bids)) : 0
  const maxOffset = askCount ? Math.max(0, length(asks) - askCount) : 0
  // 手动滚动后锚定价位，买一变化时不把正在看的挂单带走。
  const relative = anchor !== null && bids.length > 0 ? anchor - bids[0]! : offset
  const bestIndex = bids[0] ?? (asks[0] === undefined ? null : asks[0] - 1)
  const shift =
    linkedTop !== undefined && bestIndex !== null
      ? linkedTop - count - bestIndex
      : Math.max(minOffset, Math.min(maxOffset, relative))
  const vertical = !settings.fixedCenter && !split && askCount && bidCount
  function indices(keys: number[], direction: number, n: number) {
    if (linkedTop !== undefined && bestIndex !== null) {
      const size = Math.max(0, Math.min(2 * count, count + shift * direction))
      return Array.from({ length: size }, (_, i) =>
        direction > 0 ? linkedTop - size + 1 + i : linkedTop - 2 * count + size - i,
      )
    }
    const delta = shift * direction
    // 上下排列时两侧共用一个窗口，只有整侧移出后才会跳过最优报价。
    const start = Math.max(0, vertical ? delta - n : delta)
    const size = vertical ? Math.min(2 * n, n + delta) : n
    const limit = Math.max(0, Math.min(length(keys) - start, size))
    if (!settings.emptyLevels) return keys.slice(start, start + limit)
    return Array.from({ length: limit }, (_, i) => keys[0]! + (i + start) * direction)
  }
  const askKeys = indices(asks, 1, askCount)
  const bidKeys = indices(bids, -1, bidCount)
  const indicesToDraw = [...askKeys, ...bidKeys]
  const changeMode = settings.changes === 'pulling' || settings.changes === 'stacking' ? settings.changes : 'both'
  const rows = domRows({
    bids: depth.bids,
    asks: depth.asks,
    tally,
    changes,
    tick,
    step,
    top: 0,
    count: indicesToDraw.length,
    indices: indicesToDraw,
    depth: 'cumulative',
    units: settings.units === 'usd' ? 'usd' : 'base',
    flow: settings.measure === 'count' ? 'count' : 'volume',
    changeMode,
  })
  const askRows = rows.slice(0, askKeys.length)
  const bidRows = rows.slice(askKeys.length)
  // 失衡取订阅到的两侧整本。滚动或切成只看一侧时，占比不应跟着窗口漂移。
  const usd = settings.units === 'usd'
  const windowSeconds = Number(settings.pullWindow ?? 5)
  let pullStack = stream.pulls.read(
    depth.time,
    step,
    { bid: buyLevels, ask: sellLevels },
    windowSeconds,
    usd ? step * tick : 0,
  )
  // 累计口径与 KATANA「挂单增减」列完全相同，成交造成的减少不当成撤单。
  if (windowSeconds === 0) {
    const net = changes.grouped(step, changeMode, usd ? 'usd' : 'base')
    pullStack = { bid: net, ask: net }
  }
  let maxChange = 0
  for (const side of [pullStack.bid, pullStack.ask])
    for (const change of side.values()) maxChange = Math.max(maxChange, Math.abs(change))
  const peak = stream.scale.update(step, usd, depth.time)
  const sizes: number[] = []
  // 前 20 个有量档用于累计阶梯，所有正数档用于热力，均按显示单位。
  function measure(keys: number[], levels: ReadonlyMap<number, number>) {
    let total = 0
    let near = 0
    for (const [i, index] of keys.entries()) {
      const amount = levels.get(index)! * (usd ? index * step * tick : 1)
      if (settings.heatmap && amount > 0) sizes.push(amount)
      if (i < DEPTH_LEVELS) near += amount
      total += amount
    }
    return { total, near }
  }
  const buy = measure(bids, buyLevels)
  const sell = measure(asks, sellLevels)
  sizes.sort((a, b) => a - b)
  const percentile = (p: number) => sizes[Math.ceil(p * sizes.length) - 1] ?? 0
  return {
    ...stream.price(bid, ask),
    bidTicks: bid === null ? null : Math.round(bid / tick),
    askTicks: ask === null ? null : Math.round(ask / tick),
    bestIndex: bids[0] ?? null,
    heat: heatRange(peak('p80', percentile(0.8)), peak('p99', percentile(0.99)), Number(settings.sensitivity ?? 33)),
    pullStack,
    maxChange,
    asks: split ? askRows : askRows.reverse(),
    bids: bidRows,
    last,
    share: buy.total + sell.total ? buy.total / (buy.total + sell.total) : null,
    spread: bid === null || ask === null ? null : ask - bid,
    maxSize: {
      bid: peak(
        'bid',
        bidRows.reduce((v, r) => Math.max(v, r.bidLevel ?? 0), 0),
      ),
      ask: peak(
        'ask',
        askRows.reduce((v, r) => Math.max(v, r.askLevel ?? 0), 0),
      ),
    },
    maxTotal: peak('total', Math.max(1, buy.near, sell.near)),
    maxVolume: rows.reduce((v, r) => Math.max(v, r.volume ?? 0), 0),
    minOffset,
    maxOffset,
    offset: shift,
  }
}
