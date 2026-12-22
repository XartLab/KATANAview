// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthUpdate, OrderBook, Trade } from '@katanaview/chart'
import { formatAmount, type DomRow } from '../kit/market/dom-model'
import { askBucket, bidBucket } from '../kit/toolbar/grouping'
import type { Settings } from '../kit/types'

// 2026-12-22 对照 OpenMarket OrderbookDOM 与 worker 的会话分布、逐秒深度和补单规则。
// L2 无订单身份。补单是成交未被可见深度下降解释的部分，不认作真实冰山单。
export type DomSignalRow = {
  bidChanges?: number
  askChanges?: number
  recent?: number
  recentSide?: 'buy' | 'sell'
  recentAlpha?: number
  recentSplit?: boolean
  session?: number
  priorSession?: number
  cvd?: number
  label?: string
  big?: boolean
  poc?: boolean
  valueArea?: boolean
  single?: boolean
}
type Flow = { buy: number; sell: number }
type Sample = Flow & { bid: number; ask: number }
type Cell = Sample & { usd: number; reloadBid: number; reloadAsk: number; recent?: Trade }
const empty = (): Flow => ({ buy: 0, sell: 0 })
const sample = (): Sample => ({ ...empty(), bid: 0, ask: 0 })
function slot<T>(map: Map<number, T>, key: number, make: () => T): T {
  let value = map.get(key)
  if (!value) map.set(key, (value = make()))
  return value
}
function add(map: Map<number, Flow>, trade: Trade) {
  if (trade.side !== 'unknown') slot(map, trade.price, empty)[trade.side] += trade.amount
}
const volume = (v: Flow) => v.buy + v.sell
const scale = (price: number, unit: unknown) => (unit === 'notional' || unit === 'usd' ? price : 1)

// 成交分布以原生数量确定 POC 与 70% 价值区。相邻两档等量时先取低价。
// Singles 从两端向内至首个高于门槛的价位，原页每端最多标记 32 档。
function profile(cells: Map<number, Cell>, threshold: number) {
  const active = [...cells].filter(([, v]) => volume(v) > 0).sort(([a], [b]) => a - b)
  const singles = new Set<number>()
  const prefix = new Map<number, number>()
  let poc = 0,
    total = 0,
    net = 0
  for (const [i, [id, v]] of active.entries()) {
    total += volume(v)
    if (volume(v) > volume(active[poc][1])) poc = i
    net += v.buy - v.sell
    prefix.set(id, net)
  }
  if (!active.length) return { prefix, singles }
  let low = poc,
    high = poc,
    sum = volume(active[poc][1])
  while (sum < total * 0.7 && (low > 0 || high < active.length - 1)) {
    const prev = low > 0 ? volume(active[low - 1][1]) : -1
    const next = high + 1 < active.length ? volume(active[high + 1][1]) : -1
    if (prev >= next) {
      low--
      sum += prev
    } else {
      high++
      sum += next
    }
  }
  for (const dir of [-1, 1]) {
    for (let j = 0; j < Math.min(32, active.length); j++) {
      const [id, v] = active[dir > 0 ? j : active.length - j - 1]
      if (volume(v) > threshold || singles.has(id)) break
      singles.add(id)
    }
  }
  return { poc: active[poc][0], low: active[low][0], high: active[high][0], singles, prefix }
}

const DAY = 86400000
export class DomSignals {
  private readonly seconds = new Map<number, Map<number, Sample>>()
  private readonly recent = new Map<number, Trade>()
  private readonly session = new Map<number, Flow>()
  private readonly anchored = new Map<number, Flow>()
  private start = 0
  private boundary = 0
  private anchor = 0
  private large = new Set<string>()
  private seen = new Set<string>()
  private lastPrune = -1
  private previousRule = ''
  alarm = 0
  total = ''
  reset() {
    this.session.clear()
    this.anchored.clear()
    this.seconds.clear()
    this.recent.clear()
    this.large.clear()
    this.seen.clear()
    this.lastPrune = -1
    this.previousRule = ''
    this.start = 0
    this.total = ''
  }
  private at(time: number, price: number) {
    const second = Math.floor(time / 1000)
    // 切到别的视图后画布暂停，行情还在收，过期不依赖下一次绘制。
    if (second > this.lastPrune) {
      this.lastPrune = second
      for (const key of this.seconds.keys()) if (second - key >= 40) this.seconds.delete(key)
      for (const [p, t] of this.recent) if (time - t.time >= 60000) this.recent.delete(p)
    }
    return slot(
      slot(this.seconds, Math.floor(time / 1000), () => new Map<number, Sample>()),
      price,
      sample,
    )
  }
  depth(book: OrderBook, update: DepthUpdate) {
    if (book.time === null) return
    for (const side of ['bid', 'ask'] as const) {
      const before = side === 'bid' ? book.bids : book.asks
      const changes = side === 'bid' ? update.bids : update.asks
      const seen = update.snapshot ? new Set<number>() : null
      for (const { price, amount } of changes) {
        seen?.add(price)
        const delta = amount - (before.get(price) ?? 0)
        if (delta) this.at(update.time, price)[side] += delta
      }
      if (seen) for (const [price, amount] of before) if (!seen.has(price)) this.at(update.time, price)[side] -= amount
    }
  }
  trades(batch: readonly Trade[]) {
    for (const trade of batch) {
      if (trade.side === 'unknown' || trade.amount <= 0) continue
      const { price, side, time } = trade
      const start = Math.floor((time - this.boundary) / DAY) * DAY + this.boundary
      if (start < this.start) continue
      if (start > this.start) {
        this.session.clear()
        this.start = start
      }
      add(this.session, trade)
      if (this.anchor && time >= this.anchor) add(this.anchored, trade)
      if (time >= (this.recent.get(price)?.time ?? 0)) this.recent.set(price, trade)
      this.at(time, price)[side] += trade.amount
    }
  }
  rows(
    rows: readonly DomRow[],
    s: Settings,
    tick: number,
    step: number,
    now: number,
  ): ReadonlyMap<number, DomSignalRow> {
    const result = new Map<number, DomSignalRow>()
    const boundary = Number(s.sessionBoundaryUtcMinutes || 0) * 60000
    if (this.boundary !== boundary || now >= this.start + DAY) {
      this.boundary = boundary
      const next = Math.floor((now - boundary) / DAY) * DAY + boundary
      if (next > this.start) this.session.clear()
      this.start = next
    }
    const anchor = Number(s.vapAnchor || 0)
    if (this.anchor !== anchor) {
      this.anchor = anchor
      this.anchored.clear()
    }
    const cells = new Map<number, Cell>()
    const index = (price: number, buy: boolean) => (buy ? askBucket : bidBucket)(Math.round(price / tick), step)
    const get = (id: number) => slot<Cell>(cells, id, () => ({ ...sample(), usd: 0, reloadBid: 0, reloadAsk: 0 }))
    const totals = empty()
    const prior = new Map<number, number>()
    if (anchor && s.dualProfile)
      for (const [price, v] of this.session) {
        for (const side of ['buy', 'sell'] as const) {
          const id = index(price, side === 'buy')
          prior.set(id, (prior.get(id) ?? 0) + v[side] * scale(price, s.units))
        }
      }
    for (const [price, v] of anchor ? this.anchored : this.session) {
      for (const side of ['buy', 'sell'] as const) {
        if (!v[side]) continue
        const c = get(index(price, side === 'buy'))
        c[side] += v[side]
        c.usd += v[side] * price
        totals[side] += v[side] * scale(price, s.units)
      }
    }
    this.total =
      s.sessionVap && s.sessionVapTotals
        ? '▲ ' + formatAmount(totals.buy) + '  ▼ ' + formatAmount(totals.sell) + '  Σ ' + formatAmount(volume(totals))
        : ''
    const current = Math.floor(now / 1000)
    for (const [sec, levels] of this.seconds) {
      const age = current - sec
      // 原页的最长补单窗口 40 秒，最长挂撤窗口 30 秒。按秒聚合，不保留逐笔列表。
      if (age >= 40) {
        this.seconds.delete(sec)
        continue
      }
      const pull = s.pullStack && age < Number(s.pullStackWindow)
      const reload = s.reload && age < Number(s.reloadWindow)
      if (!pull && !reload) continue
      for (const [price, v] of levels) {
        const bid = get(index(price, false)),
          ask = get(index(price, true))
        if (pull) {
          bid.bid += v.bid * scale(price, s.units)
          ask.ask += v.ask * scale(price, s.units)
        }
        if (reload) {
          bid.reloadBid += Math.max(0, v.sell + Math.min(0, v.bid))
          ask.reloadAsk += Math.max(0, v.buy + Math.min(0, v.ask))
        }
      }
    }
    const ttl = Number(s.recentTtl) * 1000
    for (const [price, t] of this.recent) {
      if (now - t.time >= 60000) {
        this.recent.delete(price)
        continue
      }
      if (!s.recentTraded || now - t.time >= ttl) continue
      const c = get(index(price, t.side === 'buy'))
      if (!c.recent || c.recent.time < t.time) c.recent = t
    }
    const p = profile(cells, s.singles ? Number(s.singlesThreshold) : 0)
    const large = new Set<string>()
    const seen = new Set<string>()
    const rule = [s.bigLot, s.bigLotThreshold, s.bigLotUnit, tick, step].join('/')
    const floor = Number(s.pullStackThreshold)
    for (const row of rows) {
      const { index: id, price } = row
      const c = cells.get(id)
      const v: DomSignalRow = {}
      const marks: string[] = []
      if (c) {
        if (c.bid && Math.abs(c.bid) >= floor) v.bidChanges = c.bid
        if (c.ask && Math.abs(c.ask) >= floor) v.askChanges = c.ask
        if (c.recent && c.recent.side !== 'unknown') {
          v.recent = c.recent.amount * scale(c.recent.price, s.units)
          v.recentSide = c.recent.side
          v.recentAlpha = Math.min(1, 1 - (now - c.recent.time) / ttl)
          v.recentSplit = !!s.recentSplit
        }
        if (s.sessionVap && volume(c) > 0) {
          v.session = s.units === 'usd' ? c.usd : volume(c)
          v.poc = !!s.pocVa && p.poc === id
          v.valueArea = !!s.pocVa && (p.low === id || p.high === id)
          v.single = p.singles.has(id)
          if (v.single) marks.push('•')
        }
        v.cvd = p.prefix.get(id)
        if (s.imbalance) {
          const dominates = (amount: number, opposite: number) =>
            amount > 0 &&
            amount * scale(price, s.imbalanceUnit) >= Number(s.imbalanceFloor) &&
            amount >= Number(s.imbalanceRatio) * opposite
          if (dominates(c.buy, cells.get(id - 1)?.sell ?? 0)) marks.push('▲')
          if (dominates(c.sell, cells.get(id + 1)?.buy ?? 0)) marks.push('▼')
        }
        if (s.bigVol && volume(c) > 0 && volume(c) * scale(price, s.bigVolUnit) >= Number(s.bigVolThreshold))
          marks.push('◆')
      }
      v.priorSession = prior.get(id)
      for (const side of ['bid', 'ask'] as const) {
        const displayed = (side === 'bid' ? row.bidLevel : row.askLevel) ?? 0
        seen.add(side + id)
        if (!displayed) continue
        const native = displayed / scale(price, s.units)
        if (
          s.bigLot &&
          Number(s.bigLotThreshold) > 0 &&
          native * scale(price, s.bigLotUnit) >= Number(s.bigLotThreshold)
        ) {
          large.add(side + id)
          v.big = true
        }
        const hidden = (side === 'bid' ? c?.reloadBid : c?.reloadAsk) ?? 0
        if (
          s.reload &&
          hidden > 0 &&
          hidden >= native * Number(s.reloadMultiple) &&
          hidden * scale(price, s.reloadUnit) >= Number(s.reloadThreshold)
        )
          marks.push('↻')
      }
      if (v.big) marks.push('●')
      if (marks.length) v.label = marks.join('')
      result.set(id, v)
    }
    if (
      this.previousRule === rule &&
      s.bigLotSound &&
      [...large].some((id) => this.seen.has(id) && !this.large.has(id))
    )
      this.alarm++
    this.previousRule = rule
    this.large = large
    this.seen = seen
    return result
  }
}
