// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { detectImmediateExecution } from './immediate-exec'

describe('detectImmediateExecution', () => {
  it('flags crossing buy and sell limit orders against top-of-book or last', () => {
    expect(
      detectImmediateExecution({
        side: 'buy',
        type: 'limit',
        price: '101',
        stopPrice: '',
        last: '100',
        book: { bid: 99.5, ask: 100.5 },
      }),
    ).toEqual({
      side: 'buy',
      reason: 'limit_crosses_book',
      orderPrice: '101',
      referencePrice: '100.5',
    })

    expect(
      detectImmediateExecution({
        side: 'sell',
        type: 'limit',
        price: '99',
        stopPrice: '',
        last: '100',
        book: { bid: 99.5, ask: 100.5 },
      }),
    ).toEqual({
      side: 'sell',
      reason: 'limit_crosses_book',
      orderPrice: '99',
      referencePrice: '99.5',
    })

    expect(
      detectImmediateExecution({
        side: 'buy',
        type: 'limit',
        price: '99',
        stopPrice: '',
        last: '100',
        book: { bid: 99.5, ask: 100.5 },
      }),
    ).toBeNull()
  })

  it('flags already-triggered buy/sell stops and ignores market orders', () => {
    expect(
      detectImmediateExecution({
        side: 'buy',
        type: 'stop',
        price: '',
        stopPrice: '99.5',
        last: '100',
        book: null,
      }),
    ).toMatchObject({ reason: 'stop_already_triggered' })

    expect(
      detectImmediateExecution({
        side: 'sell',
        type: 'stop_limit',
        price: '100',
        stopPrice: '100.5',
        last: '100',
        book: null,
      }),
    ).toMatchObject({ reason: 'stop_already_triggered' })

    expect(
      detectImmediateExecution({
        side: 'buy',
        type: 'market',
        price: '120',
        stopPrice: '80',
        last: '100',
        book: null,
      }),
    ).toBeNull()
  })
})
