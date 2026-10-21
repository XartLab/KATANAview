// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart/datafeed'
import { quoteAt } from './levels'
import {
  MINUTE,
  SECONDS,
  SIM_EPOCH,
  clamp,
  minuteDetail,
  minuteIndex,
  priceAt,
  type MinuteDetail,
  type SimInstrument,
} from './minute'
import { uniform } from './noise'
import { minuteRandom } from './path'

// 模拟逐笔：每一秒的量拆成多笔成交，成交打在买一卖一上，买一卖一跟着价格路径走。价格一律换成「第几个最小变动价位」的整数来算。
// - 价格的去向：首尾是这一秒的开盘价、收盘价（秒点），中间是一条首尾固定的布朗桥，抖动比布朗运动小（JITTER），夹在开收之间。
// - 成交按主动单成组，一张单是同一毫秒的一笔或几笔：多数一笔；有时同一价位拆成几笔（拆单，量各不相同）；有时从卖一（买一）
//   往外一档一档吃（扫档）。主动方多半顺着价格的去向（主动买把价格往上推），不顺的按这一秒的主动买量占比抽。
// - 每张单打在当时的买一卖一上：主动买打在卖一、主动卖打在买一；价差拉开时偶尔打在价差里（隐藏单）。
//   同一张单的几笔之间盘口不变（撮合完一张单才推一次盘口），所以扫档的后几笔价格在成交前的卖一之上（买一之下）。
// - 一张单撮合完，买一卖一挪到价格去向在下一张单那一刻的位置，价差多数一个价位、偶尔拉开几档；但不越过刚成交的价：
//   主动买之后卖一不低于成交价，主动卖之后买一不高于成交价。逆着去向的单因此会让价差暂时拉开，下一张顺向的单再收回来。
// - 第一笔在这一秒的第 0 毫秒、价格是开盘价，最后一笔是收盘价，中间的都在两者之间：合起来正好是这一秒的 1 秒 K 线。
//   为此收尾那一串跟最后一张同向的单一路走向收盘价、不越过它。
// - 秒与秒之间：每一秒开头那一刻有一个主动方和一个买一卖一（种子 + 秒序号的纯函数），开盘价正好打在它的卖一或买一上；
//   上一秒的最后一笔与这一秒的第一笔都按它成交。所以前一笔的成交后报价就是后一笔的成交前报价，跨秒、跨分钟都接得上，
//   而且算一秒不用先算上一秒。
// - 挂单量：买一卖一的量取盘口模型（levels.ts）在成交那一刻的第一档，跟那一刻的整本（depth.ts）对得上。
// - 笔数跟着这一秒的量走；每笔的量是对数正态（有大有小），买卖两边分别正好凑满这一秒的主动买量与主动卖量；大单另算一笔。

/** 一秒最多几笔（峰值约 200 笔/秒是 KATANAview DOM 规格里的上限，这里留一点余量）。 */
const MAX_PER_SECOND = 300
/** 一笔跟前一笔同属一张单的概率；已经连上一笔之后再连的概率（几笔一张的单，长度大致是几何分布）。 */
const JOIN = 0.05
const JOIN_MORE = 0.45
/** 几笔一张的单里扫档的占比，其余是同一价位拆成几笔。 */
const SWEEP_SHARE = 0.5
/** 价差：多数时候一个价位，WIDE 的概率拉开到 2–WIDE_MAX 个价位。 */
const WIDE = 0.07
const WIDE_MAX = 4
/** 价差拉开时，一笔的单打在价差里的概率。 */
const INSIDE = 0.3
/** 主动方顺着去向：P(主动买) = 主动买占比 + LEAN·tanh(到下一张单要走几个价位)，夹在 [0.05, 0.95]。 */
const LEAN = 0.4
/** 秒内价格去向的抖动，相对布朗运动的倍数：照布朗运动的话相邻两笔动辄差十来个价位，买一卖一跟不上。 */
const JITTER = 0.35

type Side = 'buy' | 'sell'
/** 某一刻的主动方与买一卖一（以最小变动价位计）。 */
type Touch = { side: Side; bid: number; ask: number }

const spreadWidth = (u: number) => (u < WIDE ? 2 + Math.floor((u / WIDE) * (WIDE_MAX - 1)) : 1)

/** 第 second 秒（从 SIM_EPOCH 数起）开头那一刻：price 打在卖一（主动买）或买一（主动卖）上。 */
function boundary(seed: number, second: number, price: number): Touch {
  const width = spreadWidth(uniform(seed, second, 0, 42))
  return uniform(seed, second, 0, 41) < 0.5
    ? { side: 'buy', bid: price - width, ask: price }
    : { side: 'sell', bid: price, ask: price + width }
}

function gauss(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/**
 * 一秒的成交按列存（逐笔、盘口、按价位汇总共用，后两者不用为每一笔建对象）。价格以最小变动价位计。
 * 第 e 张单在这一秒的第 times[e] 毫秒，主动方是 sides[e]，它的笔是 [starts[e], starts[e + 1])；
 * bids[e]、asks[e] 是它成交前的买一卖一，也就是第 e - 1 张的成交后；bids[张数]、asks[张数] 是最后一张的成交后。
 */
export type SecondPrints = {
  /** 这一秒开始的时刻。 */
  start: number
  times: Int32Array
  sides: Side[]
  starts: Int32Array
  bids: Float64Array
  asks: Float64Array
  prices: Float64Array
  amounts: Float64Array
}

/** 第 i 秒（0–59）的全部成交，按时间升序。 */
export function secondPrints(instrument: SimInstrument, detail: MinuteDetail, i: number): SecondPrints {
  const { sim: spec, precision } = instrument
  const factor = 10 ** precision
  const random = minuteRandom(spec.seed, detail.minute, 100 + i)
  const start = SIM_EPOCH + detail.minute * MINUTE + i * 1000
  const second = detail.minute * SECONDS + i
  const v0 = detail.path[i]
  const v1 = detail.path[i + 1]
  const open = Math.round(priceAt(spec, v0) * factor)
  const close = Math.round(priceAt(spec, v1) * factor)
  const low = Math.min(open, close)
  const high = Math.max(open, close)
  const head = boundary(spec.seed, second, open)
  const tail = boundary(spec.seed, second + 1, close)

  const whale = detail.whale[i]
  const buyBase = detail.buy[i] - Math.max(0, whale)
  const sellBase = detail.volume[i] - detail.buy[i] + Math.min(0, whale)
  const regular = (detail.volume[i] - Math.abs(whale)) / (spec.volume / SECONDS)
  // 至少：开头一张、收尾一张、大单一张；首尾同向时中间还要一张反向的（两边都有量，两边就都要有笔）。
  const required = 2 + (whale === 0 ? 0 : 1) + (head.side === tail.side ? 1 : 0)
  const count = Math.max(required, Math.min(MAX_PER_SECOND, Math.round(spec.trades * regular * (0.6 + 0.8 * random()))))
  const whaleAt = whale === 0 ? -1 : 1 + Math.floor(random() * (count - 2))

  // 分组：一笔连上前一笔就同属一张单；大单自成一张；连上的笔数不超过 count - required，保证张数够。
  const firsts: number[] = []
  const eventOf = new Int32Array(count)
  let spare = count - required
  for (let k = 0; k < count; k += 1) {
    const join =
      k > 0 &&
      spare > 0 &&
      k !== whaleAt &&
      k - 1 !== whaleAt &&
      random() < (firsts[firsts.length - 1] === k - 1 ? JOIN : JOIN_MORE)
    if (join) spare -= 1
    else firsts.push(k)
    eventOf[k] = firsts.length - 1
  }
  const events = firsts.length
  const last = events - 1
  const starts = Int32Array.from([...firsts, count])
  const whaleEvent = whale === 0 ? -1 : eventOf[whaleAt]

  // 时间：第一张在第 0 毫秒，其余在 1–999 毫秒里随机、排好序，一张单一个毫秒（撞上的往后挪，挪出头再往前挤；张数不到 999，挤得下）：
  // 同一毫秒、同一方向的几笔就正好是一张单。
  const times = new Int32Array(events)
  for (let e = 1; e < events; e += 1) times[e] = 1 + Math.floor(random() * 999)
  times.subarray(1).sort()
  for (let e = 1; e < events; e += 1) times[e] = Math.max(times[e], times[e - 1] + 1)
  for (let e = last; e > 0 && times[e] > 999 - (last - e); e -= 1) times[e] = 999 - (last - e)

  // 去向：每张单那一刻价格该在哪（价位，带小数）。布朗桥一毫秒的方差是 1/60000（单位同路径值），再乘 JITTER。
  const target = new Float64Array(events)
  const walk = new Float64Array(events)
  const scale = JITTER / Math.sqrt(1000 * SECONDS)
  for (let e = 1; e < events; e += 1) walk[e] = walk[e - 1] + gauss(random) * scale * Math.sqrt(times[e] - times[e - 1])
  const drift = walk[last] + gauss(random) * scale * Math.sqrt(1000 - times[last])
  for (let e = 1; e < last; e += 1) {
    const t = times[e] / 1000
    target[e] = clamp(priceAt(spec, v0 + walk[e] - t * drift + t * (v1 - v0)) * factor, low, high)
  }
  target[0] = open
  target[last] = close

  // 主动方：首尾按秒开头那一刻的，大单按它自己的，其余多半顺着去向。
  const share = buyBase / (buyBase + sellBase)
  const sides: Side[] = []
  for (let e = 0; e < events; e += 1) {
    if (e === 0) sides.push(head.side)
    else if (e === last) sides.push(tail.side)
    else if (e === whaleEvent) sides.push(whale > 0 ? 'buy' : 'sell')
    else sides.push(random() < clamp(share + LEAN * Math.tanh(target[e + 1] - target[e]), 0.05, 0.95) ? 'buy' : 'sell')
  }
  if (head.side === tail.side) {
    const other: Side = head.side === 'buy' ? 'sell' : 'buy'
    const middle: number[] = []
    for (let e = 1; e < last; e += 1) if (e !== whaleEvent) middle.push(e)
    if (!middle.some((e) => sides[e] === other)) sides[middle[Math.floor(random() * middle.length)]] = other
  }
  // 收尾那一串：从 run 起到最后一张都跟最后一张同向，它们一路走向收盘价、不越过它（前面至少有一张反向的，所以 run ≥ 1）。
  let run = last
  while (sides[run - 1] === tail.side) run -= 1

  // 逐张撮合。bids[e]、asks[e] 是第 e 张单成交前的买一卖一，也就是第 e - 1 张的成交后；最后一张的成交后是下一秒开头那一刻的。
  const prices = new Float64Array(count)
  const bids = new Float64Array(events + 1)
  const asks = new Float64Array(events + 1)
  bids[0] = head.bid
  asks[0] = head.ask
  bids[events] = tail.bid
  asks[events] = tail.ask
  for (let e = 0; e < events; e += 1) {
    const side = sides[e]
    const bid = bids[e]
    const ask = asks[e]
    const size = starts[e + 1] - starts[e]
    const inner = e > 0 && e < last
    // 这张单能成交的价格范围：这一秒的开收之间；收尾那一串不越过收盘价。
    const lo = side === 'sell' && e >= run ? close : low
    const hi = side === 'buy' && e >= run ? close : high
    let price = side === 'buy' ? ask : bid
    if (size === 1 && inner && ask - bid >= 2 && random() < INSIDE) {
      const from = Math.max(bid + 1, lo)
      const to = Math.min(ask - 1, hi)
      if (from <= to) price = from + Math.floor(random() * (to - from + 1))
    }
    const sweep = size > 1 && inner && random() < SWEEP_SHARE
    for (let k = starts[e]; k < starts[e + 1]; k += 1) {
      prices[k] = price
      if (sweep) price = clamp(price + (side === 'buy' ? 1 : -1), lo, hi)
    }
    if (e === last) continue

    // 成交后：挪到下一张单那一刻的去向，下一张单的卖一（买一）落在它能成交的范围里；不越过刚成交的价。
    const traded = prices[starts[e + 1] - 1]
    const next = sides[e + 1]
    const width = spreadWidth(random())
    const pinned = e + 1 === last
    const nextRun = e + 1 >= run
    if (next === 'buy') {
      const floor = pinned ? close : side === 'buy' ? Math.max(low, traded) : low
      asks[e + 1] = clamp(Math.round(target[e + 1] + width / 2), floor, nextRun ? close : high)
      bids[e + 1] = side === 'sell' ? Math.min(asks[e + 1] - width, traded) : asks[e + 1] - width
    } else {
      const ceiling = pinned ? close : side === 'sell' ? Math.min(high, traded) : high
      bids[e + 1] = clamp(Math.round(target[e + 1] - width / 2), nextRun ? close : low, ceiling)
      asks[e + 1] = side === 'buy' ? Math.max(bids[e + 1] + width, traded) : bids[e + 1] + width
    }
  }

  // 量：对数正态权重，两边分别凑满。
  const amounts = new Float64Array(count)
  let buyWeight = 0
  let sellWeight = 0
  for (let k = 0; k < count; k += 1) {
    if (k === whaleAt) continue
    amounts[k] = Math.exp(gauss(random))
    if (sides[eventOf[k]] === 'buy') buyWeight += amounts[k]
    else sellWeight += amounts[k]
  }
  for (let k = 0; k < count; k += 1) {
    if (k === whaleAt) amounts[k] = Math.abs(whale)
    else if (sides[eventOf[k]] === 'buy') amounts[k] = (amounts[k] * buyBase) / buyWeight
    else amounts[k] = (amounts[k] * sellBase) / sellWeight
  }
  return { start, times, sides, starts, bids, asks, prices, amounts }
}

/** 第 i 秒（0–59）的全部成交，按时间升序，带成交前后的买一卖一。 */
export function secondTrades(instrument: SimInstrument, detail: MinuteDetail, i: number): Trade[] {
  const factor = 10 ** instrument.precision
  const { start, times, sides, starts, bids, asks, prices, amounts } = secondPrints(instrument, detail, i)
  const out: Trade[] = []
  for (let e = 0; e < sides.length; e += 1) {
    const time = start + times[e]
    const before = quoteAt(instrument, bids[e], asks[e], time)
    const after = quoteAt(instrument, bids[e + 1], asks[e + 1], time)
    for (let k = starts[e]; k < starts[e + 1]; k += 1) {
      // 同一张单的几笔之间盘口不变，最后一笔之后才变。
      const quote = k === starts[e + 1] - 1 ? after : before
      out.push({
        id: `${start}-${k}`,
        time,
        price: prices[k] / factor,
        amount: amounts[k],
        side: sides[e],
        before: { ...before },
        after: { ...quote },
      })
    }
  }
  return out
}

/** time 时最近一笔成交（不晚于 time）的成交价与成交后的买一卖一，以最小变动价位计；起点之前没有。 */
export function lastTouch(instrument: SimInstrument, time: number): { price: number; bid: number; ask: number } | null {
  if (time < SIM_EPOCH) return null
  const minute = minuteIndex(time)
  const prints = secondPrints(
    instrument,
    minuteDetail(instrument.sim, minute),
    Math.floor((time - SIM_EPOCH - minute * MINUTE) / 1000),
  )
  // 第一张单在这一秒的第 0 毫秒，所以总找得到。
  let e = prints.sides.length - 1
  while (prints.start + prints.times[e] > time) e -= 1
  return { price: prints.prices[prints.starts[e + 1] - 1], bid: prints.bids[e + 1], ask: prints.asks[e + 1] }
}

export type SimTradesRequest = { start?: number; end?: number; limit: number; now: number }

/** 升序返回时间在 [start, end]（end 不传就是 now）里最近的 limit 笔；起点之前、now 之后没有。 */
export function simTrades(instrument: SimInstrument, { start, end, limit, now }: SimTradesRequest): Trade[] {
  const upper = Math.min(end ?? now, now)
  const lower = Math.max(start ?? SIM_EPOCH, SIM_EPOCH)
  const chunks: Trade[][] = []
  let count = 0
  let detail: MinuteDetail | null = null
  for (
    let second = Math.floor(upper / 1000) * 1000;
    second >= Math.floor(lower / 1000) * 1000 && count < limit;
    second -= 1000
  ) {
    const minute = minuteIndex(second)
    if (detail?.minute !== minute) detail = minuteDetail(instrument.sim, minute)
    const trades = secondTrades(instrument, detail, (second - SIM_EPOCH - minute * MINUTE) / 1000).filter(
      (trade) => trade.time >= lower && trade.time <= upper,
    )
    chunks.push(trades)
    count += trades.length
  }
  const out = chunks.reverse().flat()
  return out.length > limit ? out.slice(out.length - limit) : out
}
