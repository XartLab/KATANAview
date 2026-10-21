// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote } from '@katanaview/chart/datafeed'
import { SIM_EPOCH, type SimInstrument } from './minute'
import { quickNormal, uniform } from './noise'

// 模拟盘口每一档的量：「种子 + 价位 + 离最优价几档 + 时间」的纯函数。整本（depth.ts）与逐笔带的买一卖一挂单量（trades.ts）
// 都从这里取，所以两边对得上。价位一律用「第几个最小变动价位」的整数。
// - 每侧最近 TOUCH 档一定有单，往外慢慢变疏（离最优价约 DENSE 档时还有四成价位有单）。
// - 每档的量挂在价位本身上，不跟着离最优价的距离变：价格走动时盘口不跟着变，热力图上的亮带停在价位上，不跟着价格拖尾
//   （2026-10-07 以前近档按距离变薄、每 400ms 重抽，热力图满屏竖纹、亮带跟着价格走）。各档按自己的节奏换量，增量只有该变的那些。
//   最优价附近 NEAR 档另外每两秒闪动一次。
// - 成簇：相邻 CLUSTER_TICKS 个价位一起偏多或偏少，一簇一分半钟换一次；合并档位后各档的量才拉得开，
//   按百分位上色时大半是冷色、少数是热色，跟真实盘口在热力图上的样子一样。
// - 墙：偶尔有一档挂一笔大单，一挂几分钟，整数价位更常见；它在热力图里是一条亮线。

export const TOUCH = 10
const NEAR = 20
/** 档位疏密：离最优价 k 档有单的概率是 FAR + (1 - FAR)·exp(-k / DENSE)。 */
const FAR = 0.03
const DENSE = 600
/** 档位有没有单、量多少、墙在不在，各自多久重抽一次（毫秒）；每档的起点错开。 */
const EXIST_PERIOD = 20_000
const SLOW_PERIOD = 8_000
const FAST_PERIOD = 2_000
const WALL_PERIOD = 300_000
const CLUSTER_PERIOD = 90_000
/** 挂单成簇：相邻 CLUSTER_TICKS 个价位一起偏多或偏少（对数正态，σ = CLUSTER_SIGMA）。 */
const CLUSTER_TICKS = 40
const CLUSTER_SIGMA = 1.2
/** 一档一个墙时段里出墙的概率；整十、整百、整千价位依次更高。 */
const WALL_CHANCE = 0.0003
const WALL_SIZE = 25

export const BID = 0
export const ASK = 1

/** 第 idx 个价位在 time 时属于第几个时段（每个价位的起点按自己的相位错开）。 */
function slot(seed: number, idx: number, time: number, period: number, salt: number): number {
  return Math.floor((time - SIM_EPOCH + uniform(seed, idx, salt) * period) / period)
}

function wallChance(idx: number): number {
  if (idx % 1000 === 0) return WALL_CHANCE * 60
  if (idx % 100 === 0) return WALL_CHANCE * 20
  if (idx % 10 === 0) return WALL_CHANCE * 4
  return WALL_CHANCE
}

/** 离最优价 k 档的第 idx 个价位在 time 时挂的量；没有单是 0。 */
export function levelAmount(instrument: SimInstrument, side: number, idx: number, k: number, time: number): number {
  const { seed, volume } = instrument.sim
  const unit = volume / 60
  const wallSlot = slot(seed, idx, time, WALL_PERIOD, 70 + side)
  const wall = uniform(seed, idx, wallSlot, 72 + side) < wallChance(idx)
  const exists =
    wall ||
    k < TOUCH ||
    uniform(seed, idx, slot(seed, idx, time, EXIST_PERIOD, 74 + side), 76 + side) <
      FAR + (1 - FAR) * Math.exp(-k / DENSE)
  if (!exists) return 0
  const cluster = Math.floor(idx / CLUSTER_TICKS)
  const crowd = Math.exp(
    CLUSTER_SIGMA * quickNormal(seed, cluster, slot(seed, cluster, time, CLUSTER_PERIOD, 88 + side), 90 + side) -
      CLUSTER_SIGMA ** 2 / 2,
  )
  let amount =
    unit *
    crowd *
    Math.exp(0.6 * quickNormal(seed, idx, slot(seed, idx, time, SLOW_PERIOD, 78 + side), 80 + side) - 0.18)
  if (k < NEAR)
    amount *= Math.exp(0.5 * quickNormal(seed, idx, slot(seed, idx, time, FAST_PERIOD, 82 + side), 84 + side) - 0.125)
  if (wall) amount += unit * WALL_SIZE * Math.exp(0.5 * quickNormal(seed, idx, wallSlot, 86 + side))
  return amount
}

/** 最优买价、卖价（以最小变动价位计）在 time 时的买一卖一：价格与这两档的量，跟那一刻整本的第一档一样。 */
export function quoteAt(instrument: SimInstrument, bid: number, ask: number, time: number): Quote {
  const factor = 10 ** instrument.precision
  return {
    bid: bid / factor,
    bidSize: levelAmount(instrument, BID, bid, 0, time),
    ask: ask / factor,
    askSize: levelAmount(instrument, ASK, ask, 0, time),
  }
}
