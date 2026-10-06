import type { DepthLevel } from '@katanaview/chart'
import { SIM_EPOCH, round, type SimInstrument } from './minute'
import { quickNormal, uniform } from './noise'
import { simTrades } from './trades'

// 模拟盘口：任意时刻的整本都是「种子 + 时间」的纯函数，可以随时算、每次一样；增量就是前后两本的差。
// - 最优买卖价跟着最近一笔成交：主动买按卖一成交，所以卖一 = 成交价、买一低一个价位；主动卖反过来。
// - 每侧覆盖最优价往外 BAND 的价格范围（最多 MAX_TICKS 个价位）：最近 TOUCH 档一定有单，往外越来越疏。
// - 每档的量挂在价位本身上（不跟着离最优价的距离变），各档按自己的节奏换量，所以价格走动时远处的档不动，增量只有该变的那些。
//   最优价附近 NEAR 档另外快速闪动、并且薄一些，像真实盘口那样。
// - 墙：偶尔有一档挂一笔大单，一挂几分钟，整数价位更常见；它在热力图里是一条亮线。

/** 每侧覆盖的价格范围（相对最近成交价），最多 MAX_TICKS 个价位：每 100ms 算一本，SIM1 一本约 2–3ms。 */
const BAND = 0.02
const MAX_TICKS = 4000
const TOUCH = 10
const NEAR = 20
/** 档位疏密：离最优价 k 档有单的概率是 FAR + (1 - FAR)·exp(-k / DENSE)。 */
const FAR = 0.03
const DENSE = 150
/** 档位有没有单、量多少、墙在不在，各自多久重抽一次（毫秒）；每档的起点错开。 */
const EXIST_PERIOD = 20_000
const SLOW_PERIOD = 8_000
const FAST_PERIOD = 400
const WALL_PERIOD = 300_000
/** 一档一个墙时段里出墙的概率；整十、整百、整千价位依次更高。 */
const WALL_CHANCE = 0.0003
const WALL_SIZE = 25

const BID = 0
const ASK = 1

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
function levelAmount(instrument: SimInstrument, side: number, idx: number, k: number, time: number): number {
  const { seed, volume } = instrument.sim
  const unit = volume / 60
  const wallSlot = slot(seed, idx, time, WALL_PERIOD, 70 + side)
  const wall = uniform(seed, idx, wallSlot, 72 + side) < wallChance(idx)
  const exists = wall || k < TOUCH || uniform(seed, idx, slot(seed, idx, time, EXIST_PERIOD, 74 + side), 76 + side) < FAR + (1 - FAR) * Math.exp(-k / DENSE)
  if (!exists) return 0
  let amount = unit * Math.exp(0.6 * quickNormal(seed, idx, slot(seed, idx, time, SLOW_PERIOD, 78 + side), 80 + side) - 0.18)
  if (k < NEAR) amount *= (0.4 + (0.6 * k) / NEAR) * Math.exp(0.5 * quickNormal(seed, idx, slot(seed, idx, time, FAST_PERIOD, 82 + side), 84 + side) - 0.125)
  if (wall) amount += unit * WALL_SIZE * Math.exp(0.5 * quickNormal(seed, idx, wallSlot, 86 + side))
  return amount
}

export type SimBook = { bids: DepthLevel[]; asks: DepthLevel[] }

/** time 时的整本。买盘从高到低、卖盘从低到高；起点之前是空的。 */
export function simDepth(instrument: SimInstrument, time: number): SimBook {
  const [last] = simTrades(instrument, { end: time, limit: 1, now: time })
  if (!last) return { bids: [], asks: [] }
  const { precision } = instrument
  const tick = 10 ** -precision
  const at = Math.round(last.price / tick)
  const top = last.side === 'buy' ? { bid: at - 1, ask: at } : { bid: at, ask: at + 1 }
  const reach = Math.min(MAX_TICKS, Math.ceil((last.price * BAND) / tick))
  const bids: DepthLevel[] = []
  const asks: DepthLevel[] = []
  for (let k = 0; k <= reach; k += 1) {
    const bid = top.bid - k
    if (bid > 0) {
      const amount = levelAmount(instrument, BID, bid, k, time)
      if (amount > 0) bids.push({ price: round(bid * tick, precision), amount })
    }
    const ask = top.ask + k
    const amount = levelAmount(instrument, ASK, ask, k, time)
    if (amount > 0) asks.push({ price: round(ask * tick, precision), amount })
  }
  return { bids, asks }
}
