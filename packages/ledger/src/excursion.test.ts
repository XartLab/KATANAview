// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tripExcursion, type PricePoint } from './excursion.ts'
import { pairFills, type SpecIn } from './pairing.ts'
import { fill, INVERSE, PERP, T0 } from './test-data.ts'
import { buildTrips, type TripFill } from './trips.ts'

const scope = { accountId: 'a1', instrument: 'BTC' }
const first = (fills: TripFill[], spec: SpecIn = PERP) => buildTrips(fills, spec, scope)[0]
const at = (minutes: number) => T0 + minutes * 60_000
/** 逐笔：一个价。 */
const tick = (minutes: number, price: string): PricePoint => ({ time: at(minutes), high: price, low: price })
/** K 线：[开盘, 收盘) 一分钟。 */
const bar = (minutes: number, high: string, low: string): PricePoint => ({
  time: at(minutes),
  high,
  low,
  endTime: at(minutes + 1),
})

describe('MAE / MFE：多头', () => {
  const trip = first([fill('f1', 'buy', '2', '100', 0), fill('f2', 'sell', '2', '105', 10)])

  it('逐笔：持仓期间最低价给最大浮亏，最高价给最大浮盈；金额按持仓量，百分比按开仓成本', () => {
    const result = tripExcursion(trip, PERP, [tick(1, '99'), tick(2, '97'), tick(3, '108'), tick(4, '104')])
    expect(result).toMatchObject({
      currency: 'USDT',
      mae: '-6',
      mfe: '16',
      maePrice: '97',
      maeTime: at(2),
      mfePrice: '108',
      mfeTime: at(3),
      approximate: false,
    })
    // 开仓成本 2 × 100 = 200
    expect(result?.maePct).toBeCloseTo(-3, 9)
    expect(result?.mfePct).toBeCloseTo(8, 9)
  })

  it('K 线：取最高最低价，并标出是按 K 线、偏宽的', () => {
    const result = tripExcursion(trip, PERP, [bar(0, '101', '98'), bar(5, '109', '100')])
    expect(result).toMatchObject({ mae: '-4', mfe: '18', maePrice: '98', mfePrice: '109', approximate: true })
  })

  it('最大浮亏不会是正的、最大浮盈不会是负的：开仓那一刻是 0；一路往一个方向走也一样', () => {
    const up = tripExcursion(trip, PERP, [tick(1, '101'), tick(2, '103')])
    expect(up?.mae).toBe('0')
    expect(up?.mfe).toBe('10')
    const down = tripExcursion(first([fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '1', '90', 10)]), PERP, [
      tick(1, '95'),
    ])
    expect(down?.mfe).toBe('0')
    expect(down?.mae).toBe('-10')
  })

  it('收盘那一笔也算：平仓盈亏比持仓期间的任何价都好时，最大浮盈取平仓盈亏', () => {
    // 行情最高只到 102，但 105 平出去了（成交价是真实的）
    const result = tripExcursion(trip, PERP, [tick(1, '102')])
    expect(result?.mfe).toBe('10')
    expect(result?.mfePrice).toBe('105')
    expect(result?.mfeTime).toBe(at(10))
  })

  it('没有行情落在持仓期间：null，不拿成交价顶替', () => {
    expect(tripExcursion(trip, PERP, [])).toBeNull()
    expect(tripExcursion(trip, PERP, [tick(-5, '50'), tick(11, '500'), bar(20, '500', '1')])).toBeNull()
    // 逐笔在收盘那一刻（持仓已经没了）也不算
    expect(tripExcursion(trip, PERP, [tick(10, '500')])).toBeNull()
    // 乱七八糟的价被忽略
    expect(tripExcursion(trip, PERP, [{ time: at(1), high: 'x', low: '-1' }])).toBeNull()
  })
})

describe('MAE / MFE：空头', () => {
  it('空头：价格涨是浮亏、跌是浮盈', () => {
    const trip = first([fill('f1', 'sell', '2', '100', 0), fill('f2', 'buy', '2', '96', 10)])
    const result = tripExcursion(trip, PERP, [tick(1, '103'), tick(2, '92'), tick(3, '98')])
    expect(result).toMatchObject({ mae: '-6', mfe: '16', maePrice: '103', mfePrice: '92' })
    expect(result?.maePct).toBeCloseTo(-3, 9)
  })
})

describe('MAE / MFE：中途加仓、减仓按当时的持仓量算', () => {
  it('加仓：加仓之前只有 1 手在浮动，加仓之后 2 手在浮动', () => {
    // 100 买 1；涨到 110 再买 1；之后 104 全平在 108
    const trip = first([
      fill('f1', 'buy', '1', '100', 0),
      fill('f2', 'buy', '1', '110', 5),
      fill('f3', 'sell', '2', '108', 10),
    ])
    const result = tripExcursion(trip, PERP, [tick(1, '95'), tick(4, '110'), tick(6, '104'), tick(8, '106')])
    // 95 时只持有 1 手：−5（如果错按全程 2 手算会是 −10）；104 时 2 手：2 × 104 − (100 + 110) = −2
    expect(result).toMatchObject({ mae: '-5', maePrice: '95', mfe: '10', mfePrice: '110' })
    // 加仓后的 104 没有拉低最大浮亏，因为 −2 比 −5 浅
    expect(result?.maeTime).toBe(at(1))
    // 开仓成本 = 100 + 110 = 210
    expect(result?.maePct).toBeCloseTo((-5 / 210) * 100, 9)
  })

  it('加仓之后的浮亏用两份的成交价算：加在高位，回落就比只拿第一份亏得多', () => {
    const trip = first([
      fill('f1', 'buy', '1', '100', 0),
      fill('f2', 'buy', '1', '110', 5),
      fill('f3', 'sell', '2', '100', 10),
    ])
    const result = tripExcursion(trip, PERP, [tick(1, '101'), tick(6, '99')])
    // 99 时 2 手：2 × 99 − 210 = −12；平仓时 2 × 100 − 210 = −10
    expect(result).toMatchObject({ mae: '-12', maePrice: '99' })
  })

  it('减仓：平掉的那一份落进已实现，剩下的那一份继续浮动', () => {
    // 100 买 2；110 平 1 手（落袋 +10）；之后剩下 1 手跌到 94
    const trip = first([
      fill('f1', 'buy', '2', '100', 0),
      fill('f2', 'sell', '1', '110', 5),
      fill('f3', 'sell', '1', '96', 10),
    ])
    const result = tripExcursion(trip, PERP, [tick(1, '98'), tick(4, '108'), tick(7, '94')])
    // 98 时 2 手：−4；108 时 2 手：+16；110 减 1 手那一刻已实现 +10、剩下 1 手浮动 +10，合计 +20；
    // 94 时剩 1 手：已实现 +10，浮动 −6，合计 +4
    expect(result).toMatchObject({ mae: '-4', maePrice: '98', mfe: '20', mfePrice: '110', mfeTime: at(5) })
    // 如果把减仓后的 94 仍按 2 手算会是 −12，把它当成 mae 就错了
    expect(result?.mae).not.toBe('-12')
  })

  it('K 线跨过加仓的那一刻：加仓前后两段仓位都算（偏宽）', () => {
    const trip = first([
      fill('f1', 'buy', '1', '100', 0),
      fill('f2', 'buy', '1', '100', 0.5),
      fill('f3', 'sell', '2', '100', 3),
    ])
    // 同一根 K 线 [0,1) 里 1 手和 2 手都出现过：最低价 95 按 2 手算 −10
    const result = tripExcursion(trip, PERP, [bar(0, '101', '95')])
    expect(result).toMatchObject({ mae: '-10', approximate: true })
  })
})

describe('MAE / MFE：其他合约与进行中', () => {
  it('反向（币本位）合约：盈亏用基础币，与配对的算法一致', () => {
    const fills = [fill('f1', 'buy', '1', '50000', 0), fill('f2', 'sell', '1', '50000', 10)]
    const trip = first(fills, INVERSE)
    // 价格跌到 40000：100 × (1/50000 − 1/40000) = −0.0005 BTC，和 pairFills 的算法一样
    const paired = pairFills([fill('f1', 'buy', '1', '50000', 0), fill('f2', 'sell', '1', '40000', 5)], INVERSE)
    const result = tripExcursion(trip, INVERSE, [tick(1, '40000'), tick(2, '62500')])
    expect(result).toMatchObject({ currency: 'BTC', mae: paired.realizedPnl[0].amount, maePrice: '40000' })
    // 62500：100 × (1/50000 − 1/62500) = 0.0004
    expect(result?.mfe).toBe('0.0004')
  })

  it('合约乘数：股指期货一点值 300', () => {
    const future: SpecIn = {
      kind: 'future',
      base: 'IF',
      quote: 'CNY',
      tickSize: '0.2',
      contractSize: '300',
      allowShort: true,
    }
    const trip = first([fill('f1', 'buy', '1', '4000', 0), fill('f2', 'sell', '1', '4000', 10)], future)
    expect(tripExcursion(trip, future, [tick(1, '3990')])?.mae).toBe('-3000')
  })

  it('进行中的一笔：到最后一个行情点为止，仓位还在', () => {
    const trip = first([fill('f1', 'buy', '1', '100', 0)])
    expect(trip.status).toBe('open')
    const result = tripExcursion(trip, PERP, [tick(1, '90'), tick(2, '120'), tick(900, '95')])
    expect(result).toMatchObject({ mae: '-10', mfe: '20' })
  })

  it('点的顺序不影响结果', () => {
    const trip = first([fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '1', '101', 10)])
    const points = [tick(1, '90'), tick(2, '120'), tick(3, '95')]
    expect(tripExcursion(trip, PERP, [...points].reverse())).toEqual(tripExcursion(trip, PERP, points))
  })
})
