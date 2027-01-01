// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { positionJournalTarget } from './position-journal'

describe('仓位簿跳交易日志的筛选定位', () => {
  it('叶行同时带唯一账户与品种；跨账户品种分组只带品种；跨品种账户分组只带账户', () => {
    expect(
      positionJournalTarget({
        instrument: 'BTCUSDT.BINANCE',
        sources: [{ accountId: 'acc-1', instrument: 'BTCUSDT.BINANCE' }],
        legs: [],
      }),
    ).toEqual({ account: 'acc-1', instrument: 'BTCUSDT.BINANCE' })

    expect(
      positionJournalTarget({
        instrument: 'BTCUSDT.BINANCE',
        sources: [
          { accountId: 'acc-1', instrument: 'BTCUSDT.BINANCE' },
          { accountId: 'acc-2', instrument: 'BTCUSDT.BINANCE' },
        ],
        legs: [],
      }),
    ).toEqual({ instrument: 'BTCUSDT.BINANCE' })

    expect(
      positionJournalTarget({
        instrument: null,
        sources: [
          { accountId: 'acc-1', instrument: 'BTCUSDT.BINANCE' },
          { accountId: 'acc-1', instrument: 'ETHUSDT.BINANCE' },
        ],
        legs: [],
      }),
    ).toEqual({ account: 'acc-1' })
  })

  it('账户与品种都不唯一时返回 null；sources 为空时退回 legs', () => {
    expect(
      positionJournalTarget({
        instrument: null,
        sources: [
          { accountId: 'acc-1', instrument: 'BTCUSDT.BINANCE' },
          { accountId: 'acc-2', instrument: 'ETHUSDT.BINANCE' },
        ],
        legs: [],
      }),
    ).toBeNull()

    expect(
      positionJournalTarget({
        instrument: null,
        sources: [],
        legs: [{ accountId: 'acc-1', instrument: '600519.XSHG', leg: 'long', qty: '100' }],
      }),
    ).toEqual({ account: 'acc-1', instrument: '600519.XSHG' })
  })
})
