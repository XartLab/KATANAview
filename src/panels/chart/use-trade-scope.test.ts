// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import { chartScopeOf } from './use-trade-scope'

describe('图上的交易入口跟着走', () => {
  const paper = { id: 'p1', source: 'paper' } as Account
  const replay = { id: 'r1', source: 'replay', replay: { instrument: '600519.XSHG' } } as Account

  it('A 股的图没有交易范围（买卖条、「+」、委托线、拖线都不出），别的品种照旧', () => {
    expect(
      chartScopeOf({ replayAccount: undefined, following: false, symbol: '600519.XSHG', picked: paper }),
    ).toBeNull()
    expect(chartScopeOf({ replayAccount: replay, following: true, symbol: '600519.XSHG', picked: null })).toBeNull()
    expect(
      chartScopeOf({ replayAccount: undefined, following: false, symbol: 'BTCUSDT.BINANCE', picked: paper }),
    ).toEqual({
      accountId: 'p1',
      instrument: 'BTCUSDT.BINANCE',
    })
  })
})
