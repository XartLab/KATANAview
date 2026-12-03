// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderEvent } from '@katanaview/chart/datafeed'
import { dayReference, orderPhases, type PhaseSpan } from './ashare'
import { SIM_EPOCH, type SimInstrument } from './minute'
import { quickNormal, uniform } from './noise'
import { lastTouch } from './trades'

// 模拟 A 股逐笔委托（KATANAview #2637）：沪深逐笔委托 / 逐笔成交的样子，开发与测试用。
// 无状态：每一笔委托在它挂出的那一秒就定好命运（成交、撤单、留到收盘），哪一段时间要多少都能原样重算，
// 不用从开盘回放。价格挂在那一刻模拟成交路径的买一卖一附近（lastTouch，最小价位计），夹在涨跌停价带里。
// 阶段照 rules-cn：集合竞价只挂单（9:20 前可撤），连续竞价挂单、撤单、成交；9:25 的集合竞价撮合这一版不模拟。
// 数量与概率是模拟用的起始值，不代表真实分布（依据: 待定，真实逐笔接入后按分布再定，#2637）。

const SECOND = 1000
/** 每秒最多挂几笔（连续竞价）；集合竞价按一半。 */
const ADDS_PER_SECOND = 4
/** 成交在挂出后 1–120 秒，撤单在 1–600 秒；窗口往前看这么久才不漏掉早挂的单的结局。 */
const FILL_DELAY_S = 120
const CANCEL_DELAY_S = 600
const LOOKBACK_MS = (CANCEL_DELAY_S + 1) * SECOND

type Planned = {
  add: Extract<OrderEvent, { kind: 'add' }>
  fate: { kind: 'trade' | 'cancel'; time: number } | null
}

const phaseAt = (phases: readonly PhaseSpan[], time: number) =>
  phases.find((span) => time >= span.from && time < span.to) ?? null

/** 第 second 秒（整秒的毫秒时刻）挂出的委托与它们的结局；不在可报单时段是空。 */
function plannedAt(instrument: SimInstrument, phases: readonly PhaseSpan[], second: number): Planned[] {
  const phase = phaseAt(phases, second)
  if (!phase) return []
  const seed = instrument.sim.seed
  const index = Math.floor((second - SIM_EPOCH) / SECOND)
  const auction = phase.phase !== 'continuous'
  const count = Math.floor(uniform(seed, 7001, index) * (auction ? ADDS_PER_SECOND / 2 : ADDS_PER_SECOND + 1))
  if (count === 0) return []
  const touch = lastTouch(instrument, second)
  if (!touch) return []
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
    out.push({ add, fate })
  }
  return out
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
  const firstDay = Math.floor((lower - LOOKBACK_MS) / 86_400_000) * 86_400_000
  for (let day = firstDay; day <= upper; day += 86_400_000) {
    const phases = orderPhases(instrument, day)
    if (!phases.length) continue
    const from = Math.max(phases[0].from, Math.floor((lower - LOOKBACK_MS) / SECOND) * SECOND)
    const to = Math.min(phases.at(-1)!.to, upper)
    for (let second = from; second <= to; second += SECOND) {
      for (const { add, fate } of plannedAt(instrument, phases, second)) {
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
