// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { exitPriceAt, priceAtTicks, signedTicks, ticksFrom } from './order-ticket-offset'

describe('价 ⇄ 跳数', () => {
  it('十进制算，来回换不丢精度：0.01 的价位上 1464.86 − 1462.18 是 268 跳（截图里的 Ask + 268）', () => {
    expect(ticksFrom('1464.86', '1462.18', '0.01')).toBe(268)
    expect(priceAtTicks('1462.18', '268', '0.01')).toBe('1464.86')
    expect(priceAtTicks('0.1', '2', '0.1')).toBe('0.3')
  })

  it('不在价位上的价四舍五入到一跳；读不出、价位是 0、跳数不是整数都是 null', () => {
    expect(ticksFrom('100.26', '100', '0.1')).toBe(3)
    expect(ticksFrom('abc', '100', '0.1')).toBeNull()
    expect(ticksFrom('100', '100', '0')).toBeNull()
    expect(priceAtTicks('100', '1.5', '0.1')).toBeNull()
    expect(priceAtTicks('100', '', '0.1')).toBeNull()
  })

  it('按跳数填的止盈止损往该去的方向算：多单止盈在上、止损在下，空单反过来', () => {
    expect(exitPriceAt('buy', 'takeProfit', '1464.86', '75', '0.01')).toBe('1465.61')
    expect(exitPriceAt('buy', 'stopLoss', '1464.86', '25', '0.01')).toBe('1464.61')
    expect(exitPriceAt('sell', 'stopLoss', '100', '10', '1')).toBe('110')
  })

  it('跳数带正号写', () => {
    expect(signedTicks(268)).toBe('+268')
    expect(signedTicks(0)).toBe('0')
    expect(signedTicks(-3)).toBe('-3')
  })
})
