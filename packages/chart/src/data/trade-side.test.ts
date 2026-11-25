// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { priceVolumeRows, type Bar } from '../model/types'
import type { Quote, Trade } from './datafeed'
import { tradeBars } from './trade-bars'
import { sideInferrer } from './trade-side'

const DAY = 86_400_000
let serial = 0
const quote = (bid: number, ask: number): Quote => ({ bid, bidSize: 1, ask, askSize: 1 })
const trade = (
  time: number,
  price: number,
  amount: number,
  side: Trade['side'] = 'unknown',
  before?: Quote,
): Trade => ({ id: String(serial++), time, price, amount, side, ...(before ? { before } : {}) })

/** 一天一根时间柱：把这根柱上各价位的主动买、主动卖加起来。 */
const flow = (bars: readonly Bar[]) => {
  const rows = bars.flatMap((bar) => priceVolumeRows(bar.priceVolumes ?? new Float64Array(0)))
  const buy = rows.reduce((sum, row) => sum + row.buyVolume, 0)
  const sell = rows.reduce((sum, row) => sum + row.sellVolume, 0)
  return { buy, sell, delta: buy - sell }
}
const build = (trades: readonly Trade[], inferSide: boolean) => {
  const builder = tradeBars({ type: 'time', ms: DAY }, 1, { inferSide })
  builder.push(trades)
  return builder.bars
}

/**
 * 金样例（手算，最小价位 1，量依次是 1 到 10，全是方向不明的成交）：
 *  1 价 100 量 1：第一笔没有参照 -> 不明
 *  2 价 101 量 2：无买一卖一；比上一笔涨 -> 买
 *  3 价 101 量 3：平价沿用上一笔（买） -> 买
 *  4 价 100 量 4：跌 -> 卖
 *  5 价 100 量 5：成交前买一 99 卖一 100，价 ≥ 卖一 -> 买（tick 规则会沿用卖，所以是买卖价规则起了作用）
 *  6 价 99  量 6：成交前买一 98 卖一 100，正中间不判；比上一笔（100）跌 -> 卖
 *  7 价 100 量 7：成交前买一 99 卖一 103，离买一近 -> 卖（tick 规则会因涨判买）
 *  8 价 100 量 8：成交前买一 100 卖一 100，不成立跳过；平价沿用上一笔（卖） -> 卖
 *  9 价 100 量 9：无买一卖一；平价沿用（卖） -> 卖
 * 10 价 101 量 10：涨 -> 买
 * 买 2+3+5+10 = 20，卖 4+6+7+8+9 = 34，Delta -14；第 1 笔不明，不进买卖。
 */
const GOLDEN = [
  trade(1, 100, 1),
  trade(2, 101, 2),
  trade(3, 101, 3),
  trade(4, 100, 4),
  trade(5, 100, 5, 'unknown', quote(99, 100)),
  trade(6, 99, 6, 'unknown', quote(98, 100)),
  trade(7, 100, 7, 'unknown', quote(99, 103)),
  trade(8, 100, 8, 'unknown', quote(100, 100)),
  trade(9, 100, 9),
  trade(10, 101, 10),
]

describe('补推主动方向', () => {
  it('关着：全是方向不明的一串，买卖量与 Delta 都是 0，成交量照算', () => {
    const bars = build(GOLDEN, false)
    expect(flow(bars)).toEqual({ buy: 0, sell: 0, delta: 0 })
    expect(bars[0].volume).toBe(55)
  })

  it('开着：买卖价规则、中间价落到 tick 规则、平价沿用、第一笔不明（金样例）', () => {
    const bars = build(GOLDEN, true)
    expect(flow(bars)).toEqual({ buy: 20, sell: 34, delta: -14 })
    expect(bars[0].volume).toBe(55)
    expect(bars[0].buyVolume).toBe(20)
    // 柱内 Delta 逐笔累计：0 2 5 1 6 0 -7 -15 -24 -14，最高 6、最低 -24。
    expect([bars[0].maxDelta, bars[0].minDelta]).toEqual([6, -24])
  })

  it('给了方向的成交开关开与关结果一样，补推也不改传进来的成交', () => {
    const given = GOLDEN.map((item, index) => ({
      ...item,
      side: index % 3 === 0 ? ('sell' as const) : ('buy' as const),
    }))
    const frozen = structuredClone(given)
    const off = build(given, false)
    expect(build(given, true)).toEqual(off)
    expect(given).toEqual(frozen)
    const sides = GOLDEN.map((item) => item.side)
    build(GOLDEN, true)
    expect(GOLDEN.map((item) => item.side)).toEqual(sides)
  })

  it('交易所给了方向的成交也算「上一笔」：它后面的平价沿用它的方向', () => {
    const bars = build([trade(1, 100, 1, 'sell'), trade(2, 100, 2), trade(3, 101, 4, 'buy'), trade(4, 101, 8)], true)
    expect(flow(bars)).toEqual({ buy: 12, sell: 3, delta: 9 })
  })

  it('分批喂（先历史再追加）与一次喂结果一样，在哪里切都一样', () => {
    const whole = build(GOLDEN, true)
    for (let cut = 0; cut <= GOLDEN.length; cut++) {
      const builder = tradeBars({ type: 'time', ms: DAY }, 1, { inferSide: true })
      builder.push(GOLDEN.slice(0, cut))
      builder.push(GOLDEN.slice(cut))
      expect(builder.bars).toEqual(whole)
    }
  })

  it('每个 UTC 日重新起算：一天的结果只取决于这一天的成交', () => {
    const second = [trade(DAY + 1, 105, 3), trade(DAY + 2, 106, 5)]
    const both = build([...GOLDEN, ...second], true)
    const alone = build(second, true)
    // 第二天第一笔没有参照（昨天最后一笔是 101，不算），第二笔涨 -> 买
    expect(flow([both[1]])).toEqual({ buy: 5, sell: 0, delta: 5 })
    expect(both[1]).toEqual(alone[0])
  })

  it('Delta 柱按补推后的方向收柱', () => {
    const builder = tradeBars({ type: 'delta', delta: 5 }, 1, { inferSide: true })
    builder.push([trade(1, 100, 1), trade(2, 101, 3), trade(3, 102, 3), trade(4, 103, 1)])
    expect(builder.bars.map((bar) => bar.volume)).toEqual([7, 1])
  })

  it('sideInferrer：没有 before 时只看价格变动，不改给了方向的成交对象', () => {
    const infer = sideInferrer()
    const given = trade(1, 100, 1, 'buy')
    expect(infer(given)).toBe(given)
    expect(infer(trade(2, 99, 1)).side).toBe('sell')
    expect(infer(trade(3, 99, 1)).side).toBe('sell')
    expect(infer(trade(4, 100, 1)).side).toBe('buy')
  })
})
