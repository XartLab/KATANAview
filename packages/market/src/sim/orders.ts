// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderEvent } from '@katanaview/chart/datafeed'
import { dayReference, orderPhases, type PhaseSpan } from './ashare'
import { MINUTE, SIM_EPOCH, minuteDetail, minuteIndex, type SimInstrument } from './minute'
import { quickNormal, uniform } from './noise'
import { secondPrints } from './trades'

// 模拟 A 股逐笔委托（KATANAview #2637）：沪深逐笔委托 / 逐笔成交的样子，开发与测试用。
// 无状态：每一笔委托在它挂出的那一秒就定好命运（成交、撤单、留到收盘），哪一段时间要多少都能原样重算，
// 不用从开盘回放。价格挂在那一刻模拟成交路径的买一卖一附近（lastTouch，最小价位计），夹在涨跌停价带里。
// 阶段照 rules-cn：集合竞价只挂单（9:20 前可撤），连续竞价挂单、撤单、成交。
// 撮合：挂着的单在连续竞价里第一次被对手价碰到（买单遇卖一 ≤ 挂价、卖单遇买一 ≥ 挂价）就按挂价成交，
// 所以重建出来的盘口在连续竞价里不会交叉（买一 < 卖一）；集合竞价里可以交叉，到这场集合竞价结束时统一撮合。
// 简化：集合竞价按各自挂价成交，不算交易所那个统一的集合竞价成交价（依据: 待定，#2637 跟进）。
// 数量与概率是模拟用的起始值，不代表真实分布（依据: 待定，真实逐笔接入后按分布再定，#2637）。

const SECOND = 1000
/** 每秒最多挂几笔（连续竞价）；集合竞价按一半。 */
const ADDS_PER_SECOND = 4
/** 成交在挂出后 1–120 秒，撤单在 1–600 秒（挂着的单还可能被对手价碰到成交，所以窗口从当天开盘起看）。 */
const FILL_DELAY_S = 120
const CANCEL_DELAY_S = 600

type Planned = {
  add: Extract<OrderEvent, { kind: 'add' }>
  fate: { kind: 'trade' | 'cancel'; time: number } | null
}

const phaseAt = (phases: readonly PhaseSpan[], time: number) =>
  phases.find((span) => time >= span.from && time < span.to) ?? null

/** 一个交易日每一秒开头的买一卖一（最小价位计），和查「t 之后第一次卖一 ≤ p / 买一 ≥ p」用的线段树。 */
type DayTouch = { from: number; bid: Int32Array; ask: Int32Array; minAsk: Int32Array; maxBid: Int32Array; size: number }
const touchCache = new Map<string, DayTouch>()

function dayTouch(instrument: SimInstrument, phases: readonly PhaseSpan[]): DayTouch {
  const from = phases[0].from
  const key = `${instrument.ref}:${from}`
  const cached = touchCache.get(key)
  if (cached) return cached
  const count = Math.ceil((phases.at(-1)!.to - from) / SECOND)
  const bid = new Int32Array(count)
  const ask = new Int32Array(count)
  let detail: ReturnType<typeof minuteDetail> | null = null
  for (let i = 0; i < count; i += 1) {
    const second = from + i * SECOND
    const minute = minuteIndex(second)
    if (detail?.minute !== minute) detail = minuteDetail(instrument.sim, minute)
    // 同 lastTouch：这一秒第 0 毫秒那笔成交之后的买一卖一。
    const prints = secondPrints(instrument, detail, (second - SIM_EPOCH - minute * MINUTE) / SECOND)
    bid[i] = prints.bids[1]
    ask[i] = prints.asks[1]
  }
  let size = 1
  while (size < count) size *= 2
  const minAsk = new Int32Array(2 * size).fill(2 ** 31 - 1)
  const maxBid = new Int32Array(2 * size).fill(-(2 ** 31))
  for (let i = 0; i < count; i += 1) {
    minAsk[size + i] = ask[i]
    maxBid[size + i] = bid[i]
  }
  for (let i = size - 1; i > 0; i -= 1) {
    minAsk[i] = Math.min(minAsk[2 * i], minAsk[2 * i + 1])
    maxBid[i] = Math.max(maxBid[2 * i], maxBid[2 * i + 1])
  }
  const out = { from, bid, ask, minAsk, maxBid, size }
  if (touchCache.size > 64) touchCache.clear()
  touchCache.set(key, out)
  return out
}

/** 下标 ≥ start 里第一个满足 hit 的秒；没有是 -1。tree 是满二叉线段树，内部结点存子树的最小（卖一）或最大（买一）。 */
function firstHit(tree: Int32Array, size: number, start: number, hit: (value: number) => boolean): number {
  const walk = (node: number, lo: number, hi: number): number => {
    if (hi < start || !hit(tree[node])) return -1
    if (lo === hi) return lo
    const mid = (lo + hi) >> 1
    const left = walk(2 * node, lo, mid)
    return left >= 0 ? left : walk(2 * node + 1, mid + 1, hi)
  }
  return walk(1, 0, size - 1)
}

/** at 所在的集合竞价一直到哪一刻（相邻的同一阶段连起来算，如 9:15–9:20 与 9:20–9:30 是同一场开盘集合竞价）。 */
function auctionEnd(phases: readonly PhaseSpan[], at: number): number {
  let index = phases.findIndex((span) => at >= span.from && at < span.to)
  while (
    index + 1 < phases.length &&
    phases[index + 1].phase === phases[index].phase &&
    phases[index + 1].from === phases[index].to
  )
    index += 1
  return phases[index].to
}

/**
 * 从 time 起第一次被对手价碰到而成交的时刻；碰不到是 null。连续竞价里碰到就在那一秒成交；集合竞价里碰到的，
 * 到这场集合竞价结束时对手价仍然碰得到才成交（集合竞价统一撮合，时刻记在结束前 1 毫秒，算在这场集合竞价里）。
 */
function crossedAt(touch: DayTouch, phases: readonly PhaseSpan[], side: 'buy' | 'sell', ticks: number, time: number) {
  const reaches = (i: number) => (side === 'buy' ? touch.ask[i] <= ticks : touch.bid[i] >= ticks)
  let index = Math.ceil((time - touch.from) / SECOND)
  while (index < touch.bid.length) {
    const found =
      side === 'buy'
        ? firstHit(touch.minAsk, touch.size, index, (value) => value <= ticks)
        : firstHit(touch.maxBid, touch.size, index, (value) => value >= ticks)
    if (found < 0 || found >= touch.bid.length) return null
    const at = touch.from + found * SECOND
    const phase = phaseAt(phases, at)
    if (phase?.phase === 'continuous') return at
    if (phase && phase.phase !== 'continuous') {
      const end = auctionEnd(phases, at)
      const last = Math.min(touch.bid.length - 1, Math.floor((end - 1 - touch.from) / SECOND))
      if (reaches(last)) return end - 1
      index = last + 1
      continue
    }
    index = found + 1
  }
  return null
}

/** 第 second 秒（整秒的毫秒时刻）挂出的委托与它们的结局；不在可报单时段是空。 */
function plannedAt(instrument: SimInstrument, phases: readonly PhaseSpan[], second: number): Planned[] {
  const phase = phaseAt(phases, second)
  if (!phase) return []
  const seed = instrument.sim.seed
  const index = Math.floor((second - SIM_EPOCH) / SECOND)
  const auction = phase.phase !== 'continuous'
  const count = Math.floor(uniform(seed, 7001, index) * (auction ? ADDS_PER_SECOND / 2 : ADDS_PER_SECOND + 1))
  if (count === 0) return []
  const day = dayTouch(instrument, phases)
  const at0 = Math.floor((second - day.from) / SECOND)
  const touch = { bid: day.bid[at0], ask: day.ask[at0] }
  const factor = 10 ** instrument.precision
  const limits = dayReference(instrument, Math.floor(second / 86_400_000) * 86_400_000)?.limits ?? null
  const out: Planned[] = []
  for (let k = 0; k < count; k += 1) {
    const side = uniform(seed, 7002, index, k) < 0.5 ? 'buy' : 'sell'
    // 离最优价几档：多数挂在一档附近，少数挂远。
    const away = Math.floor(-Math.log(1 - uniform(seed, 7003, index, k) * 0.999) * 1.6)
    let ticks = side === 'buy' ? touch.bid - away : touch.ask + away
    if (limits) ticks = Math.min(Math.round(limits.up * factor), Math.max(Math.round(limits.down * factor), ticks))
    const lots = Math.max(1, Math.round(Math.exp(1.3 + 1.2 * quickNormal(seed, 7004, index, k))))
    const time = second + Math.floor(uniform(seed, 7005, index, k) * SECOND)
    const add = {
      seq: 0,
      id: '',
      time,
      kind: 'add' as const,
      orderId: `${index}-${k}`,
      side: side as 'buy' | 'sell',
      price: ticks / factor,
      amount: lots * 100,
    }
    const roll = uniform(seed, 7006, index, k)
    let fate: Planned['fate'] = null
    if (!auction && away === 0 && roll < 0.35) {
      const at = time + Math.ceil(uniform(seed, 7007, index, k) * FILL_DELAY_S) * SECOND
      if (phaseAt(phases, at)?.phase === 'continuous') fate = { kind: 'trade', time: at }
    } else if (roll < 0.75) {
      const at = time + Math.ceil(uniform(seed, 7008, index, k) * CANCEL_DELAY_S) * SECOND
      if (phaseAt(phases, at)?.cancellable) fate = { kind: 'cancel', time: at }
    }
    // 对手价先碰到就先成交：比原定的结局早，换成这一笔成交。
    const crossed = crossedAt(day, phases, add.side, ticks, time)
    if (crossed !== null && (fate === null || crossed < fate.time)) fate = { kind: 'trade', time: crossed }
    out.push({ add, fate })
  }
  return out
}

/** 一个交易日按秒记下已经算过的委托（确定性的，算一次就够）：实时订阅每 100ms 取一次窗口，不用每次从开盘重算。 */
const planCache = new Map<string, Map<number, Planned[]>>()
function dayPlans(instrument: SimInstrument, phases: readonly PhaseSpan[]) {
  const key = `${instrument.ref}:${phases[0].from}`
  let seconds = planCache.get(key)
  if (!seconds) {
    if (planCache.size > 16) planCache.clear()
    seconds = new Map()
    planCache.set(key, seconds)
  }
  const memo = seconds
  return (second: number) => {
    let plans = memo.get(second)
    if (!plans) {
      plans = plannedAt(instrument, phases, second)
      memo.set(second, plans)
    }
    return plans
  }
}

export type SimOrdersRequest = { start?: number; end?: number; limit: number; now: number }

/**
 * 时间在 [start, end]（end 不传就是 now，且不晚于 now）里的逐笔委托事件，按 seq 升序，最多最近的 limit 条。
 * seq = 毫秒时刻 × 1000 + 这一毫秒里的次序：同一毫秒的事件总是整毫秒一起生成，所以任何窗口算出的 seq 都一样。
 */
export function simOrderEvents(instrument: SimInstrument, { start, end, limit, now }: SimOrdersRequest): OrderEvent[] {
  const upper = Math.min(end ?? now, now)
  const lower = Math.max(start ?? SIM_EPOCH, SIM_EPOCH)
  if (upper < lower) return []
  const out: OrderEvent[] = []
  // 委托不跨日：一个交易日的事件只来自当天挂的单，所以从窗口起点所在的那天开盘看起。
  const firstDay = Math.floor(lower / 86_400_000) * 86_400_000
  for (let day = firstDay; day <= upper; day += 86_400_000) {
    const phases = orderPhases(instrument, day)
    if (!phases.length) continue
    const planned = dayPlans(instrument, phases)
    const to = Math.min(phases.at(-1)!.to, upper)
    for (let second = phases[0].from; second <= to; second += SECOND) {
      for (const { add, fate } of planned(second)) {
        if (add.time >= lower && add.time <= upper) out.push(add)
        if (!fate || fate.time < lower || fate.time > upper) continue
        if (fate.kind === 'cancel') {
          out.push({ ...add, time: fate.time, kind: 'cancel' })
        } else {
          const resting = add.side
          out.push({
            seq: 0,
            id: '',
            time: fate.time,
            kind: 'trade',
            price: add.price,
            amount: add.amount,
            side: resting === 'buy' ? 'sell' : 'buy',
            ...(resting === 'buy' ? { buyOrderId: add.orderId } : { sellOrderId: add.orderId }),
          })
        }
      }
    }
  }
  out.sort((a, b) => a.time - b.time || rank(a) - rank(b) || key(a).localeCompare(key(b)))
  for (let i = 0; i < out.length; i += 1) {
    const prev = out[i - 1]
    const order = prev && prev.time === out[i].time ? (prev.seq % 1000) + 1 : 0
    const seq = out[i].time * 1000 + order
    out[i] = { ...out[i], seq, id: String(seq) }
  }
  return out.length > limit ? out.slice(out.length - limit) : out
}

// 同一毫秒里先撤、再成交、后挂新单，各自内部按委托号：顺序固定，seq 才可复现。
const rank = (event: OrderEvent) => (event.kind === 'cancel' ? 0 : event.kind === 'trade' ? 1 : 2)
const key = (event: OrderEvent) =>
  event.kind === 'trade' ? (event.buyOrderId ?? event.sellOrderId ?? '') : event.orderId
