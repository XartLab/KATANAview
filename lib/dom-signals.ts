// DOM 信号检测器 —— Phase 2.1（挂在 order-book.tsx 的信号行）
//
// 全部为「历史纯函数」：输入 DomHistory + tick + 选项，输出信号结构。
// 铁律：
//   1. 本文件不含任何颜色 / React / Canvas / DOM —— 只在数据面上判型；
//   2. 阈值保守（fixture dom lane 是随机游走，易误报）——默认 3× 以上才触发；
//   3. 信号天然有界：全部基于有界环形历史，无无界累积。

import type { DomHistory, DomLevelSample, DomPrintEntry } from './dom-history'

// ---------------------------------------------------------------------------
// 选项
// ---------------------------------------------------------------------------

export type DomSignalOptions = {
  /** OBI：取 best 上下各 N 档 */ obiLevels: number
  /** spoof：环窗口（样本数） */ spoofWindow: number
  /** spoof：大单 ≥ 基线 × 倍数 */ spoofMult: number
  /** spoof：低于该值不判（相对基线，0=纯相对） */ spoofFloor: number
  /** spoof：撤单 = 最新 ≤ 尖峰 × 比例 */ spoofCollapseFrac: number
  /** spoof：只认距 best ≤ N 个 tick 的价位 */ bestRangeTicks: number
  /** absorption：扫描最近 N 笔 */ absorptionWindow: number
  /** absorption：至少 N 笔才判 */ absorptionMinPrints: number
  /** absorption：价格波动 ≤ N 个 tick 视为"价不动" */ absorptionRangeTicks: number
  /** absorption：档位成交量 ≥ 单笔均值 × 倍数 */ absorbMult: number
  /** absorption：档位成交量绝对下限 */ absorbFloor: number
  /** walls：size ≥ 全簿均值 × 倍数 */ wallMult: number
  /** walls：size 绝对下限 */ wallFloor: number
  /** gaps：间距 > N 个 tick 视为缺口 */ gapTicks: number
  /** aggression：扫描最近 N 笔 */ aggrWindow: number
  /** 每类信号输出上限 */ maxSignals: number
}

export const DOM_SIGNAL_DEFAULTS: DomSignalOptions = {
  obiLevels: 5,
  spoofWindow: 6,
  spoofMult: 3,
  spoofFloor: 0,
  spoofCollapseFrac: 0.3,
  bestRangeTicks: 1,
  absorptionWindow: 40,
  absorptionMinPrints: 5,
  absorptionRangeTicks: 3,
  absorbMult: 4,
  absorbFloor: 0,
  wallMult: 4,
  wallFloor: 0,
  gapTicks: 3,
  aggrWindow: 50,
  maxSignals: 3,
}

// ---------------------------------------------------------------------------
// 信号结构（全部无颜色；UI 层负责上色）
// ---------------------------------------------------------------------------

export type ObiSignal = { bid: number; ask: number; ratio: number }
export type SpoofSignal = {
  price: number
  side: 'bid' | 'ask'
  /** 历史尖峰（大单出现时的尺寸） */
  spike: number
  /** 最新尺寸（已撤 ≈ 0） */
  latest: number
}
export type AbsorptionSignal = { price: number; volume: number; count: number }
export type WallSignal = { price: number; size: number; side: 'bid' | 'ask' }
export type GapSignal = { price: number; gapTicks: number; side: 'bid' | 'ask' | 'spread' }
export type AggressionSignal = { buyVol: number; sellVol: number; net: number; count: number }

export type DomSignals = {
  obi: ObiSignal | null
  spoofing: SpoofSignal[]
  absorption: AbsorptionSignal | null
  walls: WallSignal[]
  gaps: GapSignal[]
  aggression: AggressionSignal
  /** 成交环内主动买卖累计 delta（有界：仅最近 printCapacity 笔） */
  domDelta: number
}

// ---------------------------------------------------------------------------
// 检测器
// ---------------------------------------------------------------------------

function largestSide(s: DomLevelSample): { size: number; side: 'bid' | 'ask' } {
  return s.bid >= s.ask ? { size: s.bid, side: 'bid' } : { size: s.ask, side: 'ask' }
}

function bestBidAsk(lv: Map<number, DomLevelSample>): { bestBid: number; bestAsk: number } {
  let bestBid = -Infinity
  let bestAsk = Infinity
  for (const s of lv.values()) {
    if (s.bid > 0 && s.price > bestBid) bestBid = s.price
    if (s.ask > 0 && s.price < bestAsk) bestAsk = s.price
  }
  return { bestBid, bestAsk }
}

/** 订单簿不平衡（OBI）：best 上 N 档买量 - 卖量 归一化到 [-1, 1]。 */
export function computeObi(history: DomHistory, levels = DOM_SIGNAL_DEFAULTS.obiLevels): ObiSignal | null {
  const lv = history.latestLevels()
  if (lv.size === 0) return null
  const { bestBid, bestAsk } = bestBidAsk(lv)
  if (bestBid === -Infinity || bestAsk === Infinity) return null

  const bids: DomLevelSample[] = []
  const asks: DomLevelSample[] = []
  for (const s of lv.values()) {
    if (s.bid > 0 && s.price <= bestBid) bids.push(s)
    if (s.ask > 0 && s.price >= bestAsk) asks.push(s)
  }
  bids.sort((a, b) => b.price - a.price)
  asks.sort((a, b) => a.price - b.price)

  let bidSum = 0
  let askSum = 0
  for (let i = 0; i < Math.min(levels, bids.length); i++) bidSum += bids[i].bid
  for (let i = 0; i < Math.min(levels, asks.length); i++) askSum += asks[i].ask

  const total = bidSum + askSum
  if (total <= 0) return null
  return { bid: bidSum, ask: askSum, ratio: (bidSum - askSum) / total }
}

/** spoofing：best 处瞬现大单（≥ 基线×mult）又撤（≤ 尖峰×collapseFrac）。 */
export function computeSpoofing(
  tick: number,
  history: DomHistory,
  o: DomSignalOptions,
): SpoofSignal[] {
  const lv = history.latestLevels()
  if (lv.size === 0) return []
  const { bestBid, bestAsk } = bestBidAsk(lv)
  const out: SpoofSignal[] = []

  for (const price of lv.keys()) {
    const ring = history.level(price)
    if (!ring || ring.length < 2) continue

    const nearBid = bestBid !== -Infinity && Math.abs(price - bestBid) <= o.bestRangeTicks * tick
    const nearAsk = bestAsk !== Infinity && Math.abs(price - bestAsk) <= o.bestRangeTicks * tick
    if (!nearBid && !nearAsk) continue

    const window = ring.slice(-Math.min(o.spoofWindow, ring.length))
    if (window.length < 2) continue

    // 基线 = 窗口内**去掉尖峰本身**的均值（尖峰污染基线会让阈值虚高，漏判）
    let spike = -1
    const sizes = window.map((s) => largestSide(s).size)
    for (let i = 0; i < sizes.length; i++) {
      if (sizes[i] > spike) spike = sizes[i]
    }
    const restCount = window.length - 1
    const restSum = sizes.reduce((a, b) => a + b, 0) - spike
    const restMean = restCount > 0 ? restSum / restCount : 0
    const spikeThreshold = Math.max(restMean * o.spoofMult, o.spoofFloor)

    if (spike < spikeThreshold) continue

    const latest = largestSide(window[window.length - 1])
    if (latest.size > spike * o.spoofCollapseFrac) continue // 还没撤，只是挂大单
    out.push({ price, side: latest.side, spike, latest: latest.size })
  }

  out.sort((a, b) => b.spike - a.spike)
  return out.slice(0, o.maxSignals)
}

/** absorption：最近窗口内价格波动 ≤ N tick、却在某一档反复成交（量 ≥ 单笔均值×mult）。 */
export function computeAbsorption(
  tick: number,
  history: DomHistory,
  o: DomSignalOptions,
): AbsorptionSignal | null {
  const prints = history.recentPrints(o.absorptionWindow)
  if (prints.length < o.absorptionMinPrints) return null

  let lo = Infinity
  let hi = -Infinity
  for (const p of prints) {
    if (p.price < lo) lo = p.price
    if (p.price > hi) hi = p.price
  }
  if (hi - lo > o.absorptionRangeTicks * tick) return null // 价在动，不是吸收

  const byLevel = new Map<number, { vol: number; count: number }>()
  for (const p of prints) {
    const e = byLevel.get(p.price)
    if (e) {
      e.vol += p.size
      e.count += 1
    } else {
      byLevel.set(p.price, { vol: p.size, count: 1 })
    }
  }
  const total = prints.reduce((a, p) => a + p.size, 0)
  const meanPrint = prints.length ? total / prints.length : 0
  const floor = Math.max(meanPrint * o.absorbMult, o.absorbFloor)

  let best: { price: number; vol: number; count: number } | null = null
  for (const [price, e] of byLevel) {
    if (e.vol >= floor && (!best || e.vol > best.vol)) best = { price, vol: e.vol, count: e.count }
  }
  return best ? { price: best.price, volume: best.vol, count: best.count } : null
}

/** walls：size ≥ 全簿均值 × mult 的静止大单。 */
export function computeWalls(history: DomHistory, o: DomSignalOptions): WallSignal[] {
  const lv = history.latestLevels()
  if (lv.size === 0) return []
  let sum = 0
  for (const s of lv.values()) sum += largestSide(s).size
  const mean = lv.size ? sum / lv.size : 0
  const floor = Math.max(mean * o.wallMult, o.wallFloor)

  const out: WallSignal[] = []
  for (const s of lv.values()) {
    const { size, side } = largestSide(s)
    if (size >= floor && size > 0) out.push({ price: s.price, size, side })
  }
  out.sort((a, b) => b.size - a.size)
  return out.slice(0, o.maxSignals)
}

/** gaps：簿内相邻档位间距 > N tick，或买卖价差过大。 */
export function computeGaps(tick: number, history: DomHistory, o: DomSignalOptions): GapSignal[] {
  const lv = history.latestLevels()
  if (lv.size === 0) return []
  const bids: number[] = []
  const asks: number[] = []
  for (const s of lv.values()) {
    if (s.bid > 0) bids.push(s.price)
    if (s.ask > 0) asks.push(s.price)
  }
  bids.sort((a, b) => b - a)
  asks.sort((a, b) => a - b)

  const out: GapSignal[] = []
  const gapPx = o.gapTicks * tick
  for (let i = 0; i < bids.length - 1; i++) {
    const d = bids[i] - bids[i + 1]
    if (d > gapPx) out.push({ price: bids[i], gapTicks: Math.round(d / tick), side: 'bid' })
  }
  for (let i = 0; i < asks.length - 1; i++) {
    const d = asks[i + 1] - asks[i]
    if (d > gapPx) out.push({ price: asks[i], gapTicks: Math.round(d / tick), side: 'ask' })
  }
  if (bids.length > 0 && asks.length > 0) {
    const d = asks[0] - bids[0]
    if (d > gapPx) out.push({ price: (asks[0] + bids[0]) / 2, gapTicks: Math.round(d / tick), side: 'spread' })
  }
  out.sort((a, b) => b.gapTicks - a.gapTicks)
  return out.slice(0, o.maxSignals)
}

/** aggressive trades：滚动窗口内主动买/卖量。 */
export function computeAggressiveTrades(history: DomHistory, o: DomSignalOptions): AggressionSignal {
  const prints = history.recentPrints(o.aggrWindow)
  let buyVol = 0
  let sellVol = 0
  for (const p of prints) {
    if (p.side === 'buy') buyVol += p.size
    else sellVol += p.size
  }
  return { buyVol, sellVol, net: buyVol - sellVol, count: prints.length }
}

/** DOM 累计 delta：成交环内 主动买 - 主动卖（有界：最近 printCapacity 笔）。 */
export function computeDomVolumeAccumulator(history: DomHistory): number {
  let net = 0
  for (const p of history.printHistory()) net += p.side === 'buy' ? p.size : -p.size
  return net
}

/** 一次调用算全部分量。tick 为价格最小单位（对齐 tick）。 */
export function computeDomSignals(
  tick: number,
  history: DomHistory,
  opts: Partial<DomSignalOptions> = {},
): DomSignals {
  const o: DomSignalOptions = { ...DOM_SIGNAL_DEFAULTS, ...opts }
  return {
    obi: computeObi(history, o.obiLevels),
    spoofing: computeSpoofing(tick, history, o),
    absorption: computeAbsorption(tick, history, o),
    walls: computeWalls(history, o),
    gaps: computeGaps(tick, history, o),
    aggression: computeAggressiveTrades(history, o),
    domDelta: computeDomVolumeAccumulator(history),
  }
}

// re-export for callers that want to type-check print entries directly
export type { DomPrintEntry }
