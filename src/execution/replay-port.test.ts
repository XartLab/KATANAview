import { describe, expect, it } from 'vite-plus/test'
import { appDefaultQty, defaultQtyFor } from './replay-port'

// 下单的默认数量照 TradingView 帮助中心 Replay Trading（2026-10-11 读）：1，外汇 1000。

describe('默认下单数量', () => {
  it('外汇 1000，其余 1', () => {
    expect(defaultQtyFor('forex')).toBe('1000')
    for (const category of ['crypto', 'stock', 'futures', 'commodity', '']) expect(defaultQtyFor(category)).toBe('1')
  })

  it('品种目录里认得的看它的类别；认不得的按 1', () => {
    expect(appDefaultQty('SIM1USDT.P@sim')).toBe('1')
    expect(appDefaultQty('NOPE@nowhere')).toBe('1')
  })
})
