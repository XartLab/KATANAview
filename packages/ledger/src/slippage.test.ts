// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { slippageOf, type SlippageFill, type SlippageIntent } from './slippage.ts'

const LINEAR = { kind: 'linear' as const, contractSize: '1' }
const INVERSE = { kind: 'inverse' as const, contractSize: '100' }
/** 到达价盘口：bid 99 / ask 101，中间价 100。 */
const market: SlippageIntent = { orderType: 'market', arrival: { bid: '99', ask: '101' } }
const fill = (side: 'buy' | 'sell', price: string, qty = '2'): SlippageFill => ({ side, price, qty })

describe('滑点：线性品种的符号', () => {
  it('买，成交价高于中间价：对我们不利，金额与基点都为正', () => {
    // 买 2 @101：s=+1, 2 × 1 × (101 − 100) = 2；基点 = 1 ÷ 100 × 10000 = 100
    expect(slippageOf(fill('buy', '101'), market, LINEAR)).toEqual({
      computable: true,
      benchmark: '100',
      amount: '2',
      bps: '100',
    })
  })

  it('守卫：买，成交价低于中间价是有利滑点，必须保持为负（有人把它夹到 ≥0 这条会红）', () => {
    // 买 2 @99.5：+1 × 2 × 1 × (99.5 − 100) = −1；基点 = −0.5 ÷ 100 × 10000 = −50
    const result = slippageOf(fill('buy', '99.5'), market, LINEAR)
    expect(result).toEqual({ computable: true, benchmark: '100', amount: '-1', bps: '-50' })
    if (!result.computable) throw new Error('应当可算')
    expect(Number(result.amount)).toBeLessThan(0)
    expect(Number(result.bps)).toBeLessThan(0)
  })

  it('卖，成交价低于中间价：对我们不利，为正', () => {
    // 卖 2 @99：s=−1, −1 × 2 × 1 × (99 − 100) = 2；基点 = −1 × (99 − 100) ÷ 100 × 10000 = 100
    expect(slippageOf(fill('sell', '99'), market, LINEAR)).toEqual({
      computable: true,
      benchmark: '100',
      amount: '2',
      bps: '100',
    })
  })

  it('卖，成交价高于中间价：有利滑点，为负', () => {
    // 卖 2 @100.5：−1 × 2 × 1 × (100.5 − 100) = −1；基点 = −1 × 0.5 ÷ 100 × 10000 = −50
    expect(slippageOf(fill('sell', '100.5'), market, LINEAR)).toEqual({
      computable: true,
      benchmark: '100',
      amount: '-1',
      bps: '-50',
    })
  })

  it('开多 / 开空 / 平多 / 平空只看 side：同价买和卖的符号相反', () => {
    // 买 1 @101 → +1；卖 1 @101 → −1 × 1 × (101 − 100) = −1（卖在高价是有利的）
    const buy = slippageOf(fill('buy', '101', '1'), market, LINEAR)
    const sell = slippageOf(fill('sell', '101', '1'), market, LINEAR)
    expect(buy).toMatchObject({ amount: '1' })
    expect(sell).toMatchObject({ amount: '-1' })
  })
})

describe('滑点：反向合约（金额是基础币）', () => {
  // 到达价中间价 50000；面值 100 美元
  const inverseMarket: SlippageIntent = { orderType: 'market', arrival: { bid: '49999', ask: '50001' } }

  it('买 2 张 @100000：不利。金额 = 1 × 2 × 100 × (1/50000 − 1/100000) = 0.002 基础币；基点 = 50000 ÷ 50000 × 10000 = 10000', () => {
    expect(slippageOf(fill('buy', '100000'), inverseMarket, INVERSE)).toEqual({
      computable: true,
      benchmark: '50000',
      amount: '0.002',
      bps: '10000',
    })
  })

  it('卖 2 张 @25000：不利。金额 = −1 × 2 × 100 × (1/50000 − 1/25000) = 0.004 基础币；基点 = −1 × (−25000) ÷ 50000 × 10000 = 5000', () => {
    expect(slippageOf(fill('sell', '25000'), inverseMarket, INVERSE)).toEqual({
      computable: true,
      benchmark: '50000',
      amount: '0.004',
      bps: '5000',
    })
  })
})

describe('滑点：限价单的改善', () => {
  it('市价单没有 limitImprovement 字段', () => {
    const result = slippageOf(fill('buy', '101'), { ...market, limitPrice: '101' }, LINEAR)
    expect(result).not.toHaveProperty('limitImprovement')
  })

  it('限价买 @101，成交 100.5：改善 = 101 − 100.5 = 0.5（正 = 比限价好）；金额 2 × (100.5 − 100) = 1', () => {
    const limit: SlippageIntent = { orderType: 'limit', limitPrice: '101', arrival: { bid: '99', ask: '101' } }
    expect(slippageOf(fill('buy', '100.5'), limit, LINEAR)).toEqual({
      computable: true,
      benchmark: '100',
      amount: '1',
      bps: '50',
      limitImprovement: '0.5',
    })
  })

  it('限价卖 @99.5，成交 100：改善 = 100 − 99.5 = 0.5；成交 99 则为 99 − 99.5 = −0.5（比限价差）', () => {
    const limit: SlippageIntent = { orderType: 'limit', limitPrice: '99.5', arrival: { bid: '99', ask: '101' } }
    expect(slippageOf(fill('sell', '100'), limit, LINEAR)).toMatchObject({ limitImprovement: '0.5' })
    expect(slippageOf(fill('sell', '99'), limit, LINEAR)).toMatchObject({ limitImprovement: '-0.5' })
  })

  it('限价单缺少 limitPrice：不给 limitImprovement', () => {
    const result = slippageOf(fill('buy', '101'), { orderType: 'limit', arrival: { bid: '99', ask: '101' } }, LINEAR)
    expect(result).not.toHaveProperty('limitImprovement')
  })
})

describe('滑点：到达价与部分成交', () => {
  it('没记下到达价：不可算，原因是 no_arrival', () => {
    expect(slippageOf(fill('buy', '101'), { orderType: 'market', arrival: null }, LINEAR)).toEqual({
      computable: false,
      reason: 'no_arrival',
    })
  })

  it('部分成交：金额按成交数量等比缩放，基点不变', () => {
    // 买 0.5 @101：0.5 × 1 × 1 = 0.5；基点仍为 100
    expect(slippageOf(fill('buy', '101', '0.5'), market, LINEAR)).toEqual({
      computable: true,
      benchmark: '100',
      amount: '0.5',
      bps: '100',
    })
  })
})
