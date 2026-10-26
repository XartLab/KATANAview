// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '../instruments'
import { quickNormal, uniform } from './noise'
import { minuteNodes, minuteRandom, secondPath } from './path'

// 模拟市场的分钟模型：品种参数、路径值换成价格、每分钟的量与它按秒的拆分。K 线、逐笔、盘口都从这里取数，
// 所以它们出自同一条路径、同一份量。

export const SIM_EPOCH = Date.UTC(2024, 0, 1)
export const MINUTE = 60_000
export const SECONDS = 60
const YEAR_MINUTES = 365.25 * 1440

export type SimSpec = {
  /** 起点价格。 */
  price: number
  /** 年化波动率。 */
  volatility: number
  /** 每分钟平均成交量（币）。 */
  volume: number
  /** 每秒平均成交笔数。 */
  trades: number
  seed: number
  /**
   * 一次除权除息（#460，只给模拟 A 股）：date 是除权除息日（交易所当地日期），bonus、cash 是每股送转股数与每股现金红利（10 送 3 派 5 是 0.3、0.5）。
   * 路径本身当成前复权价：除权日之前的不复权价是路径乘一个比例，除权日那天按交易所口径的除权参考价接上（ashare.ts）。
   */
  exRights?: { date: string; bonus: number; cash: number }
}
export type SimInstrument = Instrument & { sim: SimSpec }

const sigma = (spec: SimSpec) => spec.volatility / Math.sqrt(YEAR_MINUTES)
/** 路径值换成价格（对数价格是路径值乘每分钟波动）。 */
export const priceAt = (spec: SimSpec, value: number) => spec.price * Math.exp(sigma(spec) * value)
export const round = (value: number, precision: number) => {
  const factor = 10 ** precision
  return Math.round(value * factor) / factor
}
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** 时间所在的分钟序号（从 SIM_EPOCH 数起）。 */
export const minuteIndex = (time: number) => Math.floor((time - SIM_EPOCH) / MINUTE)

/** 这一分钟的总量与主动买量。 */
export function minuteVolume(spec: SimSpec, minute: number, v0: number, v1: number): { volume: number; buy: number } {
  const hour = Math.floor(minute / 60) % 24
  // 一天里 14:00 UTC 前后最活跃（欧美盘重叠），夜里最淡。
  const session = 1 + 0.5 * Math.cos((2 * Math.PI * (hour - 14)) / 24)
  // 一天一个活跃度：有的日子成交多、有的少，日线、周线的量才有起伏（不然几千根分钟量一加就平了）。
  const day = Math.exp(0.45 * quickNormal(spec.seed, Math.floor(minute / 1440), 0, 31) - 0.1)
  const volume =
    spec.volume *
    Math.exp(0.6 * quickNormal(spec.seed, minute, 0, 11) - 0.18) *
    (0.5 + 0.7 * Math.abs(v1 - v0)) *
    session *
    day
  const share = clamp(0.5 + 0.3 * Math.tanh(v1 - v0) + 0.12 * (uniform(spec.seed, minute, 0, 13) - 0.5), 0.05, 0.95)
  return { volume, buy: volume * share }
}

// 大单：平均每 WHALE_EVERY 秒一笔，大小是帕累托分布（重尾），以「一秒的平均权重」为单位，封顶 WHALE_CAP。
// 数取成让 SIM1 大约每一两分钟有一笔 20 万美元以上的成交（Tape 的大单预设、成交气泡要有东西看）。
const WHALE_EVERY = 60
const WHALE_TAIL = 1.2
const WHALE_CAP = 20

/** 一分钟按秒拆开的量：volume、buy 是每秒的总量与主动买量；whale 是这一秒里那笔大单的量，主动买为正、主动卖为负，没有是 0。 */
export type SecondVolumes = { volume: Float64Array; buy: Float64Array; whale: Float64Array }

/**
 * 把分钟的总量与主动买量按秒拆开：动得多的那几秒量大，往上走的那几秒买得多；偶尔有一秒挤进一笔大单，方向多半顺着这一秒的走向。
 * 拆完每秒加起来正好是分钟的量与主动买量。
 */
export function secondVolumes(
  spec: SimSpec,
  minute: number,
  path: Float64Array,
  total: { volume: number; buy: number },
): SecondVolumes {
  const random = minuteRandom(spec.seed, minute, 2)
  const buyWeight = new Float64Array(SECONDS)
  const sellWeight = new Float64Array(SECONDS)
  const whaleWeight = new Float64Array(SECONDS)
  let buySum = 0
  let sellSum = 0
  for (let i = 0; i < SECONDS; i += 1) {
    const move = (path[i + 1] - path[i]) * Math.sqrt(SECONDS)
    const weight = (0.3 + random()) * (1 + 0.8 * Math.abs(move))
    const share = 0.5 + 0.3 * Math.tanh(move)
    buyWeight[i] = weight * share
    sellWeight[i] = weight * (1 - share)
    if (random() < 1 / WHALE_EVERY) {
      const size = Math.min(WHALE_CAP, (1 - random()) ** (-1 / WHALE_TAIL))
      const buy = random() < (move > 0 ? 0.75 : 0.25)
      whaleWeight[i] = buy ? size : -size
      if (buy) buyWeight[i] += size
      else sellWeight[i] += size
    }
    buySum += buyWeight[i]
    sellSum += sellWeight[i]
  }
  const sell = total.volume - total.buy
  const volume = new Float64Array(SECONDS)
  const buy = new Float64Array(SECONDS)
  const whale = new Float64Array(SECONDS)
  for (let i = 0; i < SECONDS; i += 1) {
    buy[i] = (total.buy * buyWeight[i]) / buySum
    volume[i] = buy[i] + (sell * sellWeight[i]) / sellSum
    whale[i] = whaleWeight[i] > 0 ? (total.buy * whaleWeight[i]) / buySum : (sell * whaleWeight[i]) / sellSum
  }
  return { volume, buy, whale }
}

/** 一分钟的秒级细节：61 个秒点（路径值）与按秒拆开的量。逐笔、盘口、正在走的那一根 K 线都从这里取。 */
export type MinuteDetail = { minute: number; path: Float64Array } & SecondVolumes

function minuteEnds(spec: SimSpec, minute: number): { v0: number; v1: number } {
  const nodes = minuteNodes(spec.seed, minute, minute + 1)
  return { v0: nodes[0], v1: nodes[1] }
}

/** 首尾节点不给就现算（成批算 K 线时由调用方给，省得重算）。 */
export function minuteDetail(spec: SimSpec, minute: number, { v0, v1 } = minuteEnds(spec, minute)): MinuteDetail {
  const path = secondPath(spec.seed, minute, v0, v1, new Float64Array(SECONDS + 1))
  return { minute, path, ...secondVolumes(spec, minute, path, minuteVolume(spec, minute, v0, v1)) }
}
