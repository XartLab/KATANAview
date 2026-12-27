// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { inferChartCursorOrder } from './cursor-order-preview'

describe('inferChartCursorOrder', () => {
  it('classifies buy below market as limit and buy at/above market as stop or stop_limit', () => {
    expect(
      inferChartCursorOrder({ side: 'buy', cursorPrice: '99.5', marketPrice: '100', tick: '0.5' }),
    ).toEqual({
      side: 'buy',
      orderType: 'limit',
      price: '99.5',
      marketPrice: '100',
      tickDelta: -1,
    })

    expect(
      inferChartCursorOrder({ side: 'buy', cursorPrice: '101.0', marketPrice: '100', tick: '0.5' }),
    ).toEqual({
      side: 'buy',
      orderType: 'stop',
      price: '101',
      marketPrice: '100',
      tickDelta: 2,
    })

    expect(
      inferChartCursorOrder({ side: 'buy', cursorPrice: '101.0', marketPrice: '100', tick: '0.5', stopLimit: true }),
    ).toMatchObject({ orderType: 'stop_limit', tickDelta: 2 })
  })

  it('classifies sell above market as limit and sell at/below market as stop', () => {
    expect(
      inferChartCursorOrder({ side: 'sell', cursorPrice: '102', marketPrice: '100', tick: '1' }),
    ).toMatchObject({ side: 'sell', orderType: 'limit', tickDelta: 2 })

    expect(
      inferChartCursorOrder({ side: 'sell', cursorPrice: '98', marketPrice: '100', tick: '1' }),
    ).toMatchObject({ side: 'sell', orderType: 'stop', tickDelta: -2 })

    expect(
      inferChartCursorOrder({ side: 'buy', cursorPrice: '100', marketPrice: null, tick: '1' }),
    ).toBeNull()
  })
})
